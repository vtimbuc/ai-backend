import {
  Controller,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import type { Response } from 'express'
import 'multer'
import { streamText, Output } from 'ai'
import { openai } from '@ai-sdk/openai'
import { z } from 'zod'
import { CompletionNotesService } from './completion-notes.service'

const SYSTEM_PROMPT = `You are a medical scribe assistant. You will receive a raw transcription of a clinical appointment completion note recorded by a practitioner.

Your task is to extract and structure the transcription into clinical completion notes.

Rules:
- Preserve all clinical information from the transcription accurately. Do not fabricate or infer information not present in the transcription.
- Use clear, professional medical language.
- Omit fields that have no relevant content in the transcription (leave them out or set to null).`

export const completionNoteSchema = z.object({
  chiefComplaint: z
    .string()
    .nullable()
    .describe('The primary reason for the visit'),
  historyOfPresentIllness: z
    .string()
    .nullable()
    .describe('Relevant history and context'),
  assessment: z.string().nullable().describe('Clinical findings and diagnosis'),
  plan: z
    .string()
    .nullable()
    .describe('Treatment plan, medications, follow-ups'),
  additionalNotes: z
    .string()
    .nullable()
    .describe('Any other relevant observations'),
})

export type CompletionNote = z.infer<typeof completionNoteSchema>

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

    const transcription = await this.completionNotesService.transcribe(
      file.buffer,
    )

    const result = streamText({
      model: openai('gpt-4o'),
      system: SYSTEM_PROMPT,
      prompt: transcription,
      output: Output.object({ schema: completionNoteSchema }),
    })

    result.pipeTextStreamToResponse(res)
  }
}
