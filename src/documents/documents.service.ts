import { Injectable } from '@nestjs/common'
import { PdfParserService } from './pdf-parser.service.js'
import { ChunkerService } from './chunker.service.js'
import { EmbedderService } from './embedder.service.js'
import { VectorStoreService } from './vector-store.service.js'
import { DocumentsStore } from './documents.store.js'
import type { SearchResult, ParentChunk } from './document.schemas.js'

const MAX_PAGES = 200

@Injectable()
export class DocumentsService {
  constructor(
    private readonly pdfParser: PdfParserService,
    private readonly chunker: ChunkerService,
    private readonly embedder: EmbedderService,
    private readonly vectorStore: VectorStoreService,
    private readonly store: DocumentsStore,
  ) {}

  async processDocument(
    jobId: string,
    file: Express.Multer.File,
  ): Promise<void> {
    const documentName = file.originalname.replace(/\.pdf$/i, '')
    const startTime = Date.now()

    try {
      // Step 1: Upload PDF to Supabase Storage
      console.log(`[${jobId}] Step 1/6: Uploading PDF to Supabase Storage...`)
      const storagePath = await this.vectorStore.uploadPdf(
        file.originalname,
        file.buffer,
      )
      console.log(
        `[${jobId}] Uploaded to: ${storagePath} (${this.elapsed(startTime)})`,
      )

      // Step 2: Parse PDF via Docling (or Vision fallback)
      console.log(`[${jobId}] Step 2/6: Parsing PDF...`)
      this.store.emit(jobId, 'parsing_page', { page: 0, total: 0 })
      const parseResult = await this.pdfParser.parse(
        file.buffer,
        file.originalname,
        (step, detail) => {
          console.log(
            `[${jobId}] Parse step: ${step} ${detail ? JSON.stringify(detail) : ''} (${this.elapsed(startTime)})`,
          )
          this.store.emit(jobId, 'parsing_page', { step, ...detail })
        },
      )
      console.log(
        `[${jobId}] Parsed: ${parseResult.chunks.length} chunks, ${parseResult.pageCount} pages (${this.elapsed(startTime)})`,
      )

      // Check page count
      if (parseResult.pageCount > MAX_PAGES) {
        throw new Error(
          `PDF has ${parseResult.pageCount} pages. Maximum allowed is ${MAX_PAGES}.`,
        )
      }

      // Step 3: Create document record
      console.log(`[${jobId}] Step 3/6: Saving document to DB...`)
      this.store.emit(jobId, 'stitching', {})
      const documentId = await this.vectorStore.createDocument({
        name: documentName,
        originalFilename: file.originalname,
        storagePath,
        pageCount: parseResult.pageCount,
        parsedMarkdown: parseResult.markdown,
        formFields: parseResult.formFields,
      })
      console.log(
        `[${jobId}] Document created: ${documentId} (${this.elapsed(startTime)})`,
      )

      // Step 4: Map Docling chunks to ParentChunk format + create child chunks
      console.log(`[${jobId}] Step 4/6: Creating parent/child chunks...`)
      this.store.emit(jobId, 'chunking', { parentChunks: 0, childChunks: 0 })

      const parents: ParentChunk[] = parseResult.chunks.map((c) => ({
        content: c.text,
        metadata: {
          documentId,
          documentName,
          sectionPath: c.sectionPath,
          pageNumbers: c.pageNumbers,
          chunkType: c.chunkType,
          chunkIndex: c.chunkIndex,
        },
      }))

      // Use our chunker to create overlapping child windows from each parent
      const children = parents.map((parent) =>
        this.chunker.createChildChunks(parent.content),
      )
      const totalChildren = children.reduce((sum, c) => sum + c.length, 0)

      console.log(
        `[${jobId}] Created ${parents.length} parent chunks, ${totalChildren} child chunks (${this.elapsed(startTime)})`,
      )
      this.store.emit(jobId, 'chunking', {
        parentChunks: parents.length,
        childChunks: totalChildren,
      })

      // Step 5: Embed
      console.log(
        `[${jobId}] Step 5/6: Embedding ${totalChildren} child chunks...`,
      )
      await this.embedder.embedChildren(children, (done, total) => {
        console.log(
          `[${jobId}] Embedded ${done}/${total} chunks (${this.elapsed(startTime)})`,
        )
        this.store.emit(jobId, 'embedding', { progress: done, total })
      })

      // Step 6: Store chunks in DB
      console.log(`[${jobId}] Step 6/6: Storing chunks in database...`)
      const parentIds = await this.vectorStore.insertParentChunks(
        documentId,
        parents,
      )
      await this.vectorStore.insertChildChunks(
        parentIds,
        documentId,
        parents,
        children,
      )

      // Done
      await this.vectorStore.updateDocumentStatus(documentId, 'completed')
      console.log(
        `[${jobId}] COMPLETED in ${this.elapsed(startTime)} — ${parents.length} parents, ${totalChildren} children`,
      )
      this.store.complete(jobId, {
        documentId,
        parentChunks: parents.length,
        childChunks: totalChildren,
      })
    } catch (err) {
      console.error(`[${jobId}] FAILED after ${this.elapsed(startTime)}:`, err)
      const message =
        err instanceof Error ? err.message : 'Unknown error during processing'
      this.store.fail(jobId, message)
    }
  }

  private elapsed(startTime: number): string {
    const seconds = ((Date.now() - startTime) / 1000).toFixed(1)
    return `${seconds}s`
  }

  async search(query: string, limit: number): Promise<SearchResult[]> {
    const embedding = await this.embedder.embedQuery(query)
    return this.vectorStore.hybridSearch(embedding, query, limit)
  }

  async getDocument(id: string) {
    return this.vectorStore.getDocument(id)
  }

  async deleteAll(): Promise<void> {
    await this.vectorStore.deleteAll()
  }

  async deleteDocument(id: string): Promise<void> {
    await this.vectorStore.deleteDocument(id)
  }
}
