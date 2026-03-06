import { z } from 'zod'

export const searchQuerySchema = z.object({
  q: z.string().min(1),
  limit: z.coerce.number().int().min(1).max(20).default(5),
})

export type SearchQuery = z.infer<typeof searchQuerySchema>

export interface SearchResult {
  parentContent: string
  documentName: string
  sectionPath: string[]
  pageNumbers: number[]
  chunkType: string
  score: number
}

export interface SearchResponse {
  results: SearchResult[]
}

export interface DocumentResponse {
  id: string
  name: string
  originalFilename: string | null
  pageCount: number | null
  status: string
  error: string | null
  createdAt: string
}

export interface ParentChunkMeta {
  documentId: string
  documentName: string
  sectionPath: string[]
  pageNumbers: number[]
  chunkType: 'text' | 'table' | 'procedure' | 'diagram'
  chunkIndex: number
}

export interface ParentChunk {
  content: string
  metadata: ParentChunkMeta
}

export interface ChildChunk {
  content: string
  parentChunkId?: string
  childIndex: number
  embedding?: number[]
}

export interface FormField {
  name: string
  type: 'text' | 'checkbox' | 'radio' | 'dropdown' | 'signature'
  value: string | null
  options?: string[]
  page: number
  required?: boolean
}

export interface ExtractedImage {
  pageIndex: number | null
  data: string // base64
  label: string
}

export interface DiagramDescription {
  pageIndex: number | null
  label: string
  description: string
}

export interface DoclingChunk {
  text: string
  sectionPath: string[]
  pageNumbers: number[]
  chunkType: 'text' | 'table' | 'procedure' | 'diagram'
  chunkIndex: number
}

export interface DoclingResult {
  chunks: DoclingChunk[]
  images: ExtractedImage[]
  formFields: FormField[]
  markdown: string
  pageCount: number
}

export interface ParseResult {
  markdown: string
  chunks: DoclingChunk[]
  formFields: FormField[]
  pageCount: number
}
