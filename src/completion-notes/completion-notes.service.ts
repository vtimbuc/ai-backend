import { Injectable } from '@nestjs/common'
import { experimental_transcribe as transcribe } from 'ai'
import { openai } from '@ai-sdk/openai'

@Injectable()
export class CompletionNotesService {
  async transcribe(audioBuffer: Buffer): Promise<string> {
    const transcript = await transcribe({
      model: openai.transcription('whisper-1'),
      audio: audioBuffer,
    })

    return transcript.text
  }
}
