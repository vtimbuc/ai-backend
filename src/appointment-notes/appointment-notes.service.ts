import { Injectable, Logger } from '@nestjs/common'
import { openai } from '@ai-sdk/openai'
import { streamText, Output, generateObject } from 'ai'
import { z } from 'zod'
import {
  APPOINTMENT_NOTE_SYSTEM_PROMPT,
  RAG_QUERY_EXTRACTION_PROMPT,
  buildPrompt,
} from './appointment-note.prompt'
import { homeVisitNoteSchema } from './appointment-note.schema'
import { AppointmentNotesStore } from './appointment-notes.store'
import { EmbedderService } from '../documents/embedder.service'
import { VectorStoreService } from '../documents/vector-store.service'
import type { SearchResult } from '../documents/document.schemas'

export interface EnrichedSearchResult extends SearchResult {
  index: number
  contactNumbers: string[]
  emailAddresses: string[]
}

// UK phone number regex: matches 01x, 02x, 03x, 07x, 08x, 0800, +44, etc.
const UK_PHONE_REGEX =
  /(?:(?:\+44\s?|0)(?:\d\s?){9,10})|(?:(?:\+44\s?|0)(?:800|808|845|870|900|901|902|903)\s?\d{3,4}\s?\d{3,4})/g

// Email regex: standard email pattern for extracting addresses from RAG content
const UK_EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g

export function extractPhoneNumbers(text: string): string[] {
  const matches = text.match(UK_PHONE_REGEX)
  if (!matches) return []
  // Normalise: strip whitespace
  const unique = new Set(matches.map((m) => m.replace(/\s/g, '')))
  return Array.from(unique)
}

export function extractEmailAddresses(text: string): string[] {
  const matches = text.match(UK_EMAIL_REGEX)
  if (!matches) return []
  const unique = new Set(matches.map((m) => m.toLowerCase()))
  return Array.from(unique)
}

@Injectable()
export class AppointmentNotesService {
  private readonly logger = new Logger(AppointmentNotesService.name)

  constructor(
    private readonly store: AppointmentNotesStore,
    private readonly embedder: EmbedderService,
    private readonly vectorStore: VectorStoreService,
  ) {}

  async transcribe(audioBuffer: Buffer, mimeType: string): Promise<string> {
    const model = openai.transcription('whisper-1')

    const { text } = await model.doGenerate({
      audio: new Uint8Array(audioBuffer),
      mediaType: mimeType,
      providerOptions: { openai: { language: 'en' } },
      headers: {},
    })

    return text
  }

  async processAppointment(
    jobId: string,
    transcription: string,
  ): Promise<void> {
    try {
      // 1. Emit transcript
      this.store.setTranscript(jobId, transcription)
      this.logger.log(
        `Job ${jobId} | Transcript: ${transcription.length.toLocaleString()} chars`,
      )

      // 2. Extract RAG search queries
      this.store.setStage(jobId, 'searching_policies')
      const queries = await this.extractRagQueries(transcription)
      this.logger.log(`Job ${jobId} | RAG queries: ${JSON.stringify(queries)}`)

      // 3. Run RAG searches in parallel
      const ragExcerpts = await this.searchPolicies(queries)

      // 4. Enrich RAG results with indices and extracted phone numbers
      const enrichedResults = this.enrichRagResults(ragExcerpts)
      const withContacts = enrichedResults.filter(
        (r) => r.contactNumbers.length > 0,
      ).length
      const withEmails = enrichedResults.filter(
        (r) => r.emailAddresses.length > 0,
      ).length
      this.logger.log(
        `Job ${jobId} | Enriched results: ${withContacts}/${enrichedResults.length} have contact numbers, ${withEmails}/${enrichedResults.length} have email addresses`,
      )

      // 5. Emit RAG results to client before LLM generation
      this.store.emitRagResults(jobId, enrichedResults)

      // 6. Generate structured note with streaming
      this.store.setStage(jobId, 'generating_note')
      await this.generateNote(jobId, transcription, ragExcerpts)
    } catch (error) {
      this.logger.error(`Job ${jobId} | Appointment processing error:`, error)
      this.store.fail(
        jobId,
        'Unable to generate appointment note from this recording.',
      )
    }
  }

  private enrichRagResults(results: SearchResult[]): EnrichedSearchResult[] {
    return results.map((result, index) => ({
      ...result,
      index,
      contactNumbers: extractPhoneNumbers(result.parentContent),
      emailAddresses: extractEmailAddresses(result.parentContent),
    }))
  }

  private async extractRagQueries(transcription: string): Promise<string[]> {
    try {
      const { object } = await generateObject({
        model: openai('gpt-4.1-mini'),
        system: RAG_QUERY_EXTRACTION_PROMPT,
        prompt: `TRANSCRIPT:\n<<<\n${transcription}\n>>>`,
        schema: z.object({
          queries: z
            .array(z.string())
            .min(3)
            .max(5)
            .describe('Search queries for relevant policies'),
        }),
        temperature: 0,
      })
      return object.queries
    } catch (error) {
      this.logger.warn(
        'RAG query extraction failed, continuing without policies:',
        error,
      )
      return []
    }
  }

  private async searchPolicies(queries: string[]): Promise<SearchResult[]> {
    if (queries.length === 0) return []

    try {
      const results = await Promise.all(
        queries.map(async (query) => {
          const embedding = await this.embedder.embedQuery(query)
          const hits = await this.vectorStore.hybridSearch(embedding, query, 3)
          this.logger.log(
            `RAG query: "${query}" → ${hits.length} results: ${hits.map((h) => `[${h.score.toFixed(3)}] ${h.documentName} > ${h.sectionPath.join(' > ')}`).join(', ') || '(none)'}`,
          )
          return hits
        }),
      )

      const rawCount = results.reduce((sum, r) => sum + r.length, 0)

      // Deduplicate by parentContent, keep highest score
      const seen = new Map<string, SearchResult>()
      for (const resultSet of results) {
        for (const result of resultSet) {
          const existing = seen.get(result.parentContent)
          if (!existing || result.score > existing.score) {
            seen.set(result.parentContent, result)
          }
        }
      }

      const deduplicated = Array.from(seen.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, 10)

      this.logger.log(
        `Policy search summary: ${queries.length} queries → ${rawCount} raw results → ${deduplicated.length} deduplicated`,
      )

      return deduplicated
    } catch (error) {
      this.logger.warn(
        'Policy search failed, continuing without policies:',
        error,
      )
      return []
    }
  }

  private async generateNote(
    jobId: string,
    transcription: string,
    ragExcerpts: SearchResult[],
  ): Promise<void> {
    const prompt = buildPrompt(transcription, ragExcerpts)
    this.logger.log(
      `Job ${jobId} | LLM prompt (${prompt.length.toLocaleString()} chars):\n--- START PROMPT ---\n${prompt}\n--- END PROMPT ---`,
    )

    const result = streamText({
      model: openai('gpt-4.1'),
      system: APPOINTMENT_NOTE_SYSTEM_PROMPT,
      prompt,
      temperature: 0,
      output: Output.object({ schema: homeVisitNoteSchema }),
      onError: ({ error }) => {
        this.logger.error(`Job ${jobId} | Stream error:`, error)
      },
    })

    for await (const partial of result.partialOutputStream) {
      this.store.addPartial(jobId, partial)
    }

    const finalObject = await result.output
    if (finalObject) {
      const sectionCount = Object.keys(finalObject).length
      const actionCount = Object.values(finalObject).reduce((sum, section) => {
        if (section && 'actions' in section && Array.isArray(section.actions)) {
          return sum + section.actions.length
        }
        return sum
      }, 0)
      this.logger.log(
        `Job ${jobId} | Note generated: ${sectionCount} sections, ${actionCount} actions`,
      )
      this.store.complete(jobId, finalObject)
    }
  }
}
