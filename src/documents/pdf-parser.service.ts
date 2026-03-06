import { Injectable } from '@nestjs/common'
import { openai } from '@ai-sdk/openai'
import { generateText } from 'ai'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { DoclingService } from './docling.service.js'
import { DiagramDescriberService } from './diagram-describer.service.js'
import type { ParseResult, DoclingChunk } from './document.schemas.js'

const execFileAsync = promisify(execFile)

const EXTRACTION_PROMPT = `Convert this PDF page to markdown. Output ONLY the markdown, nothing else.

Rules:
- Extract all text faithfully in reading order. Do not paraphrase or add commentary.
- Tables: render as GitHub-flavoured markdown tables.
- Lists/procedures: preserve numbering and bullets exactly.
- Diagrams/flowcharts: transcribe labels, then describe as [DIAGRAM: Title] block.
- Checkboxes: - [ ] for empty, - [x] for checked.
- Unreadable text: output [ILLEGIBLE].
- Skip repetitive headers/footers and page numbers.
- If content continues from previous page, start with [CONTINUES FROM PREVIOUS PAGE]
- If content is cut off at bottom, end with [CONTINUES ON NEXT PAGE]`

const BATCH_SIZE = 2

export interface ParsedPage {
  pageIndex: number
  rawMarkdown: string
}

@Injectable()
export class PdfParserService {
  constructor(
    private readonly docling: DoclingService,
    private readonly diagramDescriber: DiagramDescriberService,
  ) {}

  /**
   * Parse a PDF using Docling (primary) with Ghostscript+Vision fallback.
   */
  async parse(
    pdfBuffer: Buffer,
    filename: string,
    onProgress?: (step: string, detail?: Record<string, unknown>) => void,
  ): Promise<ParseResult> {
    // Try Docling first
    const doclingAvailable = await this.docling.isAvailable()

    if (doclingAvailable) {
      try {
        return await this.parseWithDocling(pdfBuffer, filename, onProgress)
      } catch (err) {
        console.warn(
          `Docling pipeline failed, falling back to Vision: ${err instanceof Error ? err.message : err}`,
        )
      }
    } else {
      console.warn(
        'Docling service unavailable, using Ghostscript + Vision fallback',
      )
    }

    // Fallback: Ghostscript + Vision
    return this.parseWithVisionFallback(pdfBuffer, onProgress)
  }

  private async parseWithDocling(
    pdfBuffer: Buffer,
    filename: string,
    onProgress?: (step: string, detail?: Record<string, unknown>) => void,
  ): Promise<ParseResult> {
    // 1. Call Docling service
    onProgress?.('docling_converting')
    console.log('Calling Docling service for PDF conversion...')
    const doclingResult = await this.docling.convert(pdfBuffer, filename)
    console.log(
      `Docling returned ${doclingResult.chunks.length} chunks, ${doclingResult.images.length} images, ${doclingResult.formFields.length} form fields`,
    )

    // 2. Describe images/diagrams with Vision
    let diagramChunks: DoclingChunk[] = []
    if (doclingResult.images.length > 0) {
      onProgress?.('describing_diagrams', {
        count: doclingResult.images.length,
      })
      console.log(
        `Describing ${doclingResult.images.length} images with GPT-4.1 Vision...`,
      )
      const descriptions = await this.diagramDescriber.describe(
        doclingResult.images,
      )

      diagramChunks = descriptions.map((d, i) => ({
        text: `[Diagram: ${d.label}]\n${d.description}`,
        sectionPath: ['Visual Elements', d.label],
        pageNumbers: d.pageIndex ? [d.pageIndex] : [],
        chunkType: 'diagram' as const,
        chunkIndex: doclingResult.chunks.length + i,
      }))

      console.log(`Created ${diagramChunks.length} diagram description chunks`)
    }

    return {
      markdown: doclingResult.markdown,
      chunks: [...doclingResult.chunks, ...diagramChunks],
      formFields: doclingResult.formFields,
      pageCount: doclingResult.pageCount,
    }
  }

  /**
   * Fallback: original Ghostscript + Vision pipeline.
   * Returns data in the same ParseResult shape but with no form fields.
   */
  private async parseWithVisionFallback(
    pdfBuffer: Buffer,
    onProgress?: (step: string, detail?: Record<string, unknown>) => void,
  ): Promise<ParseResult> {
    onProgress?.('vision_converting')
    const pageImages = await this.convertToImages(pdfBuffer)
    const pageCount = pageImages.length

    onProgress?.('vision_extracting', { total: pageCount })
    const { markdown, pages } = await this.extractPages(pageImages)

    // Convert Vision output into DoclingChunk-shaped data
    // Each page becomes a chunk (rough but functional fallback)
    const chunks: DoclingChunk[] = pages.map((p, i) => ({
      text: p.rawMarkdown,
      sectionPath: [`Page ${p.pageIndex + 1}`],
      pageNumbers: [p.pageIndex + 1],
      chunkType: this.detectChunkType(p.rawMarkdown),
      chunkIndex: i,
    }))

    return {
      markdown,
      chunks,
      formFields: [],
      pageCount,
    }
  }

  private detectChunkType(
    content: string,
  ): 'text' | 'table' | 'procedure' | 'diagram' {
    if (content.includes('[DIAGRAM:')) return 'diagram'
    if (content.includes('|') && content.includes('---')) return 'table'
    if (/^\s*\d+\.\s/m.test(content)) return 'procedure'
    return 'text'
  }

  // ── Legacy Ghostscript + Vision methods (kept for fallback) ──

  async convertToImages(pdfBuffer: Buffer): Promise<Buffer[]> {
    const tmpDir = await mkdtemp(join(tmpdir(), 'pdf-'))
    const pdfPath = join(tmpDir, 'input.pdf')
    const outputPattern = join(tmpDir, 'page-%04d.png')

    try {
      await writeFile(pdfPath, pdfBuffer)

      console.log('Converting all PDF pages to images via Ghostscript...')
      await execFileAsync(
        'gs',
        [
          '-dNOPAUSE',
          '-dBATCH',
          '-dSAFER',
          '-sDEVICE=png16m',
          '-r200',
          '-dTextAlphaBits=4',
          '-dGraphicsAlphaBits=4',
          `-sOutputFile=${outputPattern}`,
          pdfPath,
        ],
        { maxBuffer: 50 * 1024 * 1024 },
      )

      const files = (await readdir(tmpDir))
        .filter((f) => f.startsWith('page-') && f.endsWith('.png'))
        .sort()

      const images: Buffer[] = []
      for (const file of files) {
        const buf = await readFile(join(tmpDir, file))
        images.push(buf)
      }

      console.log(`Converted ${images.length} pages to images`)

      if (images.length === 0) {
        throw new Error('Failed to convert PDF pages to images')
      }

      return images
    } finally {
      await rm(tmpDir, { recursive: true, force: true })
    }
  }

  async extractPages(
    pageImages: Buffer[],
    onProgress?: (page: number, total: number) => void,
  ): Promise<{ markdown: string; pages: ParsedPage[] }> {
    const pageCount = pageImages.length
    const pages: ParsedPage[] = []

    for (let i = 0; i < pageCount; i += BATCH_SIZE) {
      const batch = pageImages.slice(i, i + BATCH_SIZE)
      const batchNum = Math.floor(i / BATCH_SIZE) + 1
      const batchEnd = Math.min(i + BATCH_SIZE, pageCount)
      console.log(
        `  Starting Vision batch ${batchNum} (pages ${i + 1}-${batchEnd})...`,
      )

      const results = await Promise.all(
        batch.map((img, idx) =>
          this.extractPageMarkdown(img, `page ${i + idx + 1}/${pageCount}`),
        ),
      )

      for (let j = 0; j < results.length; j++) {
        pages.push({
          pageIndex: i + j,
          rawMarkdown: results[j],
        })
        onProgress?.(i + j + 1, pageCount)
      }
    }

    const markdown = this.stitchPages(pages.map((p) => p.rawMarkdown))
    return { markdown, pages }
  }

  private async extractPageMarkdown(
    imageBuffer: Buffer,
    pageLabel: string,
    maxRetries = 2,
  ): Promise<string> {
    const sizeMb = (imageBuffer.length / 1024 / 1024).toFixed(1)

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      console.log(
        `  Vision API call for ${pageLabel} (${sizeMb}MB, attempt ${attempt})...`,
      )
      const startTime = Date.now()
      const abortController = new AbortController()
      const timeout = setTimeout(() => abortController.abort(), 90_000)

      try {
        const { text } = await generateText({
          model: openai('gpt-4o'),
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: EXTRACTION_PROMPT },
                {
                  type: 'image',
                  image: imageBuffer,
                },
              ],
            },
          ],
          temperature: 0,
          abortSignal: abortController.signal,
        })

        clearTimeout(timeout)
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1)
        console.log(
          `  Vision API done for ${pageLabel} (${elapsed}s, ${text.length} chars)`,
        )
        return text
      } catch (err) {
        clearTimeout(timeout)
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1)
        console.warn(
          `  Vision API failed for ${pageLabel} after ${elapsed}s (attempt ${attempt}): ${err instanceof Error ? err.message : err}`,
        )
        if (attempt === maxRetries) {
          console.error(
            `  Giving up on ${pageLabel} after ${maxRetries} attempts`,
          )
          return `[ERROR: Failed to extract ${pageLabel}]`
        }
      }
    }

    return '' // unreachable but satisfies TypeScript
  }

  private stitchPages(pages: string[]): string {
    if (pages.length === 0) return ''
    if (pages.length === 1) return pages[0]

    const result: string[] = []

    for (let i = 0; i < pages.length; i++) {
      let content = pages[i]

      const continuesFromPrev = content.startsWith(
        '[CONTINUES FROM PREVIOUS PAGE]',
      )
      const continuesOnNext = content.endsWith('[CONTINUES ON NEXT PAGE]')

      if (continuesFromPrev) {
        content = content
          .replace('[CONTINUES FROM PREVIOUS PAGE]', '')
          .trimStart()
      }
      if (continuesOnNext) {
        content = content
          .slice(0, content.lastIndexOf('[CONTINUES ON NEXT PAGE]'))
          .trimEnd()
      }

      if (i === 0) {
        result.push(content)
      } else if (continuesFromPrev) {
        const prev = result.pop() || ''
        result.push(prev + '\n' + content)
      } else {
        result.push(content)
      }
    }

    return result.join('\n\n---\n\n')
  }
}
