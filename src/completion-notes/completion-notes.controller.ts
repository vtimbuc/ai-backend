import {
  Controller,
  Post,
  Param,
  Sse,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { extname } from 'path'
import { Observable } from 'rxjs'
import { CompletionNotesService } from './completion-notes.service'
import { CompletionNotesStore, type JobEvent } from './completion-notes.store'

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
    private readonly store: CompletionNotesStore,
  ) {}

  @Post()
  @UseInterceptors(FileInterceptor('audio'))
  async create(@UploadedFile() file: Express.Multer.File) {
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

    const job = this.store.create(transcription)

    this.completionNotesService
      .generateNote(job.id, transcription)
      .catch(() => {
        /* errors handled inside generateNote via store.fail() */
      })

    return { id: job.id }
  }

  @Sse(':id/stream')
  stream(@Param('id') id: string): Observable<MessageEvent> {
    const job = this.store.get(id)

    if (!job) {
      throw new NotFoundException(`Job ${id} not found`)
    }

    return new Observable<MessageEvent>((subscriber) => {
      for (const partial of job.partials) {
        subscriber.next({
          data: { type: 'partial', data: partial },
        } as MessageEvent)
      }

      if (job.status === 'completed') {
        subscriber.next({
          data: { type: 'final', data: job.result },
        } as MessageEvent)
        subscriber.complete()
        return
      }

      if (job.status === 'error') {
        subscriber.next({
          data: { type: 'error', data: { message: job.error } },
        } as MessageEvent)
        subscriber.complete()
        return
      }

      const listener = (event: JobEvent) => {
        subscriber.next({ data: event } as MessageEvent)
        if (event.type === 'final' || event.type === 'error') {
          subscriber.complete()
        }
      }

      this.store.subscribe(id, listener)

      subscriber.add(() => {
        this.store.unsubscribe(id, listener)
      })
    })
  }
}
