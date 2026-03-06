import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { DocumentsController } from './documents.controller.js'
import { DocumentsService } from './documents.service.js'
import { PdfParserService } from './pdf-parser.service.js'
import { DoclingService } from './docling.service.js'
import { DiagramDescriberService } from './diagram-describer.service.js'
import { ChunkerService } from './chunker.service.js'
import { EmbedderService } from './embedder.service.js'
import { VectorStoreService } from './vector-store.service.js'
import { DocumentsStore } from './documents.store.js'

@Module({
  imports: [ConfigModule],
  controllers: [DocumentsController],
  providers: [
    DocumentsService,
    PdfParserService,
    DoclingService,
    DiagramDescriberService,
    ChunkerService,
    EmbedderService,
    VectorStoreService,
    DocumentsStore,
  ],
  exports: [
    DocumentsService,
    EmbedderService,
    VectorStoreService,
  ],
})
export class DocumentsModule {}
