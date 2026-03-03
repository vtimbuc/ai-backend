import { Injectable } from '@nestjs/common'
import { openai } from '@ai-sdk/openai'
import { streamText, Output } from 'ai'
import { COMPLETION_NOTE_SYSTEM_PROMPT } from './completion-note.prompt'
import { completionNoteSchema } from './completion-note.schema'
import { CompletionNotesStore } from './completion-notes.store'

@Injectable()
export class CompletionNotesService {
  constructor(private readonly store: CompletionNotesStore) {}

  async transcribe(audioBuffer: Buffer, mimeType: string): Promise<string> {
    const model = openai.transcription('whisper-1')

    const { text } = await model.doGenerate({
      audio: new Uint8Array(audioBuffer),
      mediaType: mimeType,
      providerOptions: {},
      headers: {},
    })

    return text
  }

  async generateNote(jobId: string, transcription: string): Promise<void> {
    const result = streamText({
      model: openai('gpt-4.1'),
      system: COMPLETION_NOTE_SYSTEM_PROMPT,
      prompt: `TRANSCRIPT:\n<<<\n${transcription}\n>>>`,
      temperature: 0,
      output: Output.object({ schema: completionNoteSchema }),
      onError({ error }) {
        console.error('Stream error:', error)
      },
    })

    try {
      for await (const partial of result.partialOutputStream) {
        this.store.addPartial(jobId, partial)
      }

      const finalObject = await result.output

      this.store.complete(jobId, finalObject)
    } catch {
      this.store.fail(
        jobId,
        'Unable to generate completion note from this recording.',
      )
    }
  }
}
