import { Injectable } from '@nestjs/common'
import { openai } from '@ai-sdk/openai'

@Injectable()
export class CompletionNotesService {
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
}
