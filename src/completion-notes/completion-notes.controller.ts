import {
  Controller,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { extname } from 'path'
import type { Response } from 'express'
import { streamText, Output } from 'ai'
import { openai } from '@ai-sdk/openai'
import { COMPLETION_NOTE_SYSTEM_PROMPT } from './completion-note.prompt'
import { completionNoteSchema } from './completion-note.schema'
import { CompletionNotesService } from './completion-notes.service'

const AUDIO_MIME_TYPES: Record<string, string> = {
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  mp4: 'audio/mp4',
  mpeg: 'audio/mpeg',
  mpga: 'audio/mpeg',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  webm: 'audio/webm',
}

@Controller('completion-notes')
export class CompletionNotesController {
  constructor(
    private readonly completionNotesService: CompletionNotesService,
  ) {}

  @Post()
  @UseInterceptors(FileInterceptor('audio'))
  async transcribe(
    @UploadedFile() file: Express.Multer.File,
    @Res() res: Response,
  ) {
    if (!file) {
      throw new BadRequestException(
        'Audio file is required. Send it as multipart/form-data with field name "audio".',
      )
    }

    const ext = extname(file.originalname).toLowerCase().replace('.', '')
    const mimeType = AUDIO_MIME_TYPES[ext]

    if (!mimeType) {
      throw new BadRequestException(
        `Invalid file format. Supported formats: ${Object.keys(AUDIO_MIME_TYPES).join(', ')}`,
      )
    }

    const transcription = await this.completionNotesService.transcribe(
      file.buffer,
      mimeType,
    )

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

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    res.setHeader('Connection', 'keep-alive')

    try {
      for await (const partial of result.partialOutputStream) {
        res.write(JSON.stringify({ type: 'partial', data: partial }) + '\n')
      }

      const finalObject = await result.output

      res.write(JSON.stringify({ type: 'final', data: finalObject }) + '\n')
      res.end()
    } catch {
      res.write(
        JSON.stringify({
          type: 'error',
          data: {
            message: 'Unable to generate completion note from this recording.',
          },
        }) + '\n',
      )
      res.end()
    }
  }
}
