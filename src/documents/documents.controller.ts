import {
  Controller,
  Post,
  Get,
  Delete,
  Param,
  Query,
  Sse,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { extname } from 'path'
import { Observable } from 'rxjs'
import { DocumentsService } from './documents.service.js'
import { DocumentsStore, type JobEvent } from './documents.store.js'
import { searchQuerySchema } from './document.schemas.js'

@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly documentsService: DocumentsService,
    private readonly store: DocumentsStore,
  ) {}

  @Post()
  @UseInterceptors(FileInterceptor('file'))
  upload(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException(
        'PDF file is required. Send it as multipart/form-data with field name "file".',
      )
    }

    const ext = extname(file.originalname).toLowerCase().replace('.', '')
    if (ext !== 'pdf') {
      throw new BadRequestException('Only PDF files are supported.')
    }

    const job = this.store.create()

    this.documentsService.processDocument(job.id, file).catch(() => {
      /* errors handled inside processDocument via store.fail() */
    })

    return { id: job.id }
  }

  @Get('search')
  async search(@Query('q') q: string, @Query('limit') limit?: string) {
    const parsed = searchQuerySchema.safeParse({
      q,
      limit: limit ?? 5,
    })

    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((i) => i.message).join(', '),
      )
    }

    const results = await this.documentsService.search(
      parsed.data.q,
      parsed.data.limit,
    )
    return { results }
  }

  @Get(':id')
  async getDocument(@Param('id') id: string) {
    const doc = await this.documentsService.getDocument(id)
    if (!doc) {
      throw new NotFoundException(`Document ${id} not found`)
    }
    return {
      id: doc.id,
      name: doc.name,
      originalFilename: doc.original_filename,
      pageCount: doc.page_count,
      status: doc.status,
      error: doc.error,
      createdAt: doc.created_at,
    }
  }

  @Sse(':id/stream')
  stream(@Param('id') id: string): Observable<MessageEvent> {
    const job = this.store.get(id)

    if (!job) {
      throw new NotFoundException(`Job ${id} not found`)
    }

    return new Observable<MessageEvent>((subscriber) => {
      // Replay past events
      for (const event of job.events) {
        subscriber.next({ data: event } as MessageEvent)
      }

      if (job.status === 'completed' || job.status === 'error') {
        subscriber.complete()
        return
      }

      const listener = (event: JobEvent) => {
        subscriber.next({ data: event } as MessageEvent)
        if (event.type === 'completed' || event.type === 'error') {
          subscriber.complete()
        }
      }

      this.store.subscribe(id, listener)

      subscriber.add(() => {
        this.store.unsubscribe(id, listener)
      })
    })
  }

  @Delete()
  async deleteAll() {
    await this.documentsService.deleteAll()
    return { success: true }
  }

  @Delete(':id')
  async deleteDocument(@Param('id') id: string) {
    await this.documentsService.deleteDocument(id)
    return { success: true }
  }
}
