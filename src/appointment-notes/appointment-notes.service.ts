import { Injectable, Logger } from '@nestjs/common'
import { openai } from '@ai-sdk/openai'
import { streamText, Output, generateObject } from 'ai'
import { z } from 'zod'
import {
  RAG_QUERY_EXTRACTION_PROMPT,
  STEP1_SYSTEM_PROMPT,
  STEP2_SYSTEM_PROMPT,
  STEP3_SYSTEM_PROMPT,
  buildStep1Prompt,
  buildStep2Prompt,
  buildStep3Prompt,
} from './appointment-note.prompt'
import {
  Step1ExtractionSchema,
  Step2ActionsSchema,
  Step3ComplianceSchema,
  type Step1Extraction,
  type Step2Actions,
} from './appointment-note.schema'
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
      // 1. Store transcript
      this.store.setTranscript(jobId, transcription)
      this.logger.log(
        `Job ${jobId} | Transcript: ${transcription.length.toLocaleString()} chars`,
      )

      // 2. Extract RAG search queries
      const queries = await this.extractRagQueries(transcription)
      this.logger.log(`Job ${jobId} | RAG queries: ${JSON.stringify(queries)}`)

      // 3. Run RAG searches in parallel
      const ragExcerpts = await this.searchPolicies(queries)

      // 4. Enrich RAG results with indices and extracted phone numbers
      const enrichedResults = this.enrichRagResults(ragExcerpts)
      this.logger.log(
        `Job ${jobId} | Enriched results: ${enrichedResults.length} total`,
      )

      // 5. Store RAG results
      this.store.setRagResults(jobId, enrichedResults)

      // 6. Step 1: Clinical Extraction & SOAP
      const step1Result = await this.generateStep1(jobId, transcription)
      this.logger.log(`Job ${jobId} | Step 1 complete`)

      // 7. Step 2: Action Items & Forms (with enriched RAG contact info)
      const step2Result = await this.generateStep2(
        jobId,
        step1Result,
        transcription,
        enrichedResults,
      )
      this.logger.log(`Job ${jobId} | Step 2 complete`)

      // 8. Step 3: RAG-powered Compliance Audit (skip if no RAG documents)
      if (ragExcerpts.length > 0) {
        await this.generateStep3(
          jobId,
          step1Result,
          step2Result,
          ragExcerpts,
          transcription,
        )
        this.logger.log(`Job ${jobId} | Step 3 complete`)
      } else {
        this.logger.log(
          `Job ${jobId} | Step 3 skipped (no RAG documents retrieved)`,
        )
      }

      // 9. Complete the job
      this.store.complete(jobId)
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

  private async generateStep1(
    jobId: string,
    transcription: string,
  ): Promise<Step1Extraction> {
    const prompt = buildStep1Prompt(transcription)
    this.logger.log(
      `Job ${jobId} | Step 1 prompt (${prompt.length.toLocaleString()} chars)`,
    )

    const result = streamText({
      model: openai('gpt-4.1'),
      system: STEP1_SYSTEM_PROMPT,
      prompt,
      temperature: 0,
      output: Output.object({ schema: Step1ExtractionSchema }),
      onError: ({ error }) => {
        this.logger.error(`Job ${jobId} | Step 1 stream error:`, error)
      },
    })

    for await (const partial of result.partialOutputStream) {
      this.store.addPartial(jobId, { step1: partial })
    }

    const finalObject = await result.output
    if (!finalObject) {
      throw new Error('Step 1 produced no output')
    }

    this.store.completeStep1(jobId, finalObject)
    return finalObject
  }

  private async generateStep2(
    jobId: string,
    step1Result: Step1Extraction,
    transcription: string,
    enrichedResults: EnrichedSearchResult[],
  ): Promise<Step2Actions> {
    const step1Json = JSON.stringify(step1Result)
    const prompt = buildStep2Prompt(step1Json, transcription, enrichedResults)
    this.logger.log(
      `Job ${jobId} | Step 2 prompt (${prompt.length.toLocaleString()} chars)`,
    )

    const result = streamText({
      model: openai('gpt-4.1'),
      system: STEP2_SYSTEM_PROMPT,
      prompt,
      temperature: 0,
      output: Output.object({ schema: Step2ActionsSchema }),
      onError: ({ error }) => {
        this.logger.error(`Job ${jobId} | Step 2 stream error:`, error)
      },
    })

    for await (const partial of result.partialOutputStream) {
      this.store.addPartial(jobId, { step1: step1Result, step2: partial })
    }

    const finalObject = await result.output
    if (!finalObject) {
      throw new Error('Step 2 produced no output')
    }

    this.store.completeStep2(jobId, finalObject)
    return finalObject
  }

  private async generateStep3(
    jobId: string,
    step1Result: Step1Extraction,
    step2Result: Step2Actions,
    ragExcerpts: SearchResult[],
    transcription: string,
  ): Promise<void> {
    const prompt = buildStep3Prompt(ragExcerpts, transcription)
    this.logger.log(
      `Job ${jobId} | Step 3 prompt (${prompt.length.toLocaleString()} chars)`,
    )

    const result = streamText({
      model: openai('gpt-4.1'),
      system: STEP3_SYSTEM_PROMPT,
      prompt,
      temperature: 0,
      output: Output.object({ schema: Step3ComplianceSchema }),
      onError: ({ error }) => {
        this.logger.error(`Job ${jobId} | Step 3 stream error:`, error)
      },
    })

    for await (const partial of result.partialOutputStream) {
      this.store.addPartial(jobId, {
        step1: step1Result,
        step2: step2Result,
        step3: partial,
      })
    }

    const finalObject = await result.output
    if (!finalObject) {
      throw new Error('Step 3 produced no output')
    }

    this.store.completeStep3(jobId, finalObject)
  }
}
