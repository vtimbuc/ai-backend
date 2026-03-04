import { Injectable } from '@nestjs/common'
import { PdfParserService } from './pdf-parser.service.js'
import { ChunkerService } from './chunker.service.js'
import { EmbedderService } from './embedder.service.js'
import { VectorStoreService } from './vector-store.service.js'
import { DocumentsStore } from './documents.store.js'
import type { SearchResult } from './document.schemas.js'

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
      console.log(`[${jobId}] Step 1/7: Uploading PDF to Supabase Storage...`)
      const storagePath = await this.vectorStore.uploadPdf(
        file.originalname,
        file.buffer,
      )
      console.log(
        `[${jobId}] Uploaded to: ${storagePath} (${this.elapsed(startTime)})`,
      )

      // Step 2: Convert PDF to images (fast, no API calls)
      console.log(`[${jobId}] Step 2/7: Converting PDF pages to images...`)
      this.store.emit(jobId, 'parsing_page', { page: 0, total: 0 })
      const pageImages = await this.pdfParser.convertToImages(file.buffer)
      const pageCount = pageImages.length
      console.log(
        `[${jobId}] ${pageCount} pages converted to images (${this.elapsed(startTime)})`,
      )

      // Check page count BEFORE expensive Vision calls
      if (pageCount > MAX_PAGES) {
        throw new Error(
          `PDF has ${pageCount} pages. Maximum allowed is ${MAX_PAGES}.`,
        )
      }

      // Step 3: Extract markdown from images via GPT-4o Vision
      console.log(
        `[${jobId}] Step 3/7: Extracting text via GPT-4o Vision (${pageCount} pages)...`,
      )
      const { markdown, pages } = await this.pdfParser.extractPages(
        pageImages,
        (page, total) => {
          console.log(
            `[${jobId}] Parsed page ${page}/${total} (${this.elapsed(startTime)})`,
          )
          this.store.emit(jobId, 'parsing_page', { page, total })
        },
      )
      console.log(`[${jobId}] All pages extracted (${this.elapsed(startTime)})`)

      // Step 4: Create document record + save pages
      console.log(
        `[${jobId}] Step 4/7: Saving document and ${pages.length} pages to DB...`,
      )
      this.store.emit(jobId, 'stitching', {})
      const documentId = await this.vectorStore.createDocument({
        name: documentName,
        originalFilename: file.originalname,
        storagePath,
        pageCount,
        parsedMarkdown: markdown,
      })
      await this.vectorStore.insertPages(documentId, pages)
      console.log(
        `[${jobId}] Document created: ${documentId} (${this.elapsed(startTime)})`,
      )

      // Step 5: Chunk
      console.log(`[${jobId}] Step 5/7: Chunking document...`)
      this.store.emit(jobId, 'chunking', { parentChunks: 0, childChunks: 0 })
      const { parents, children } = this.chunker.createChunks(
        markdown,
        documentId,
        documentName,
      )
      const totalChildren = children.reduce((sum, c) => sum + c.length, 0)
      console.log(
        `[${jobId}] Created ${parents.length} parent chunks, ${totalChildren} child chunks (${this.elapsed(startTime)})`,
      )
      this.store.emit(jobId, 'chunking', {
        parentChunks: parents.length,
        childChunks: totalChildren,
      })

      // Step 6: Embed
      console.log(
        `[${jobId}] Step 6/7: Embedding ${totalChildren} child chunks...`,
      )
      await this.embedder.embedChildren(children, (done, total) => {
        console.log(
          `[${jobId}] Embedded ${done}/${total} chunks (${this.elapsed(startTime)})`,
        )
        this.store.emit(jobId, 'embedding', { progress: done, total })
      })

      // Step 7: Store chunks in DB
      console.log(`[${jobId}] Step 7/7: Storing chunks in database...`)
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
