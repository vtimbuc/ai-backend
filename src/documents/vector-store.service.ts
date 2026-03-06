import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type {
  ParentChunk,
  ChildChunk,
  SearchResult,
  FormField,
} from './document.schemas.js'

export interface DocumentRecord {
  id: string
  name: string
  original_filename: string | null
  storage_path: string | null
  parsed_markdown: string | null
  form_fields: FormField[] | null
  page_count: number | null
  status: string
  error: string | null
  created_at: string
}

@Injectable()
export class VectorStoreService {
  private readonly supabase: SupabaseClient | undefined

  constructor(private readonly config: ConfigService) {
    const url = this.config.get<string>('SUPABASE_URL')
    const key = this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY')
    if (url && key) {
      this.supabase = createClient(url, key)
    }
  }

  private requireSupabase(): SupabaseClient {
    if (!this.supabase)
      throw new Error(
        'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      )
    return this.supabase
  }

  async createDocument(doc: {
    name: string
    originalFilename: string
    storagePath: string
    pageCount: number
    parsedMarkdown: string
    formFields?: FormField[]
  }): Promise<string> {
    const row: Record<string, unknown> = {
      name: doc.name,
      original_filename: doc.originalFilename,
      storage_path: doc.storagePath,
      page_count: doc.pageCount,
      parsed_markdown: doc.parsedMarkdown,
      status: 'processing',
    }
    if (doc.formFields && doc.formFields.length > 0) {
      row.form_fields = JSON.stringify(doc.formFields)
    }

    const { data, error } = await this.requireSupabase()
      .from('documents')
      .insert(row)
      .select('id')
      .single()

    if (error) throw new Error(`Failed to create document: ${error.message}`)
    return (data as { id: string }).id
  }

  async updateDocumentStatus(
    id: string,
    status: string,
    error?: string,
  ): Promise<void> {
    const update: Record<string, unknown> = { status }
    if (error) update.error = error
    const { error: err } = await this.requireSupabase()
      .from('documents')
      .update(update)
      .eq('id', id)
    if (err) throw new Error(`Failed to update document status: ${err.message}`)
  }

  async getDocument(id: string): Promise<DocumentRecord | null> {
    const { data, error } = await this.requireSupabase()
      .from('documents')
      .select('*')
      .eq('id', id)
      .single()
    if (error) return null
    return data as DocumentRecord
  }

  async deleteAll(): Promise<void> {
    // Clear all files from storage bucket
    const { data: files } = await this.requireSupabase().storage
      .from('documents')
      .list('pdfs')
    if (files && files.length > 0) {
      const paths = files.map((f) => `pdfs/${f.name}`)
      await this.requireSupabase().storage.from('documents').remove(paths)
    }

    // Delete all rows — cascade handles pages, parent chunks, child chunks
    await this.requireSupabase()
      .from('document_child_chunks')
      .delete()
      .gte('created_at', '1970-01-01')
    await this.requireSupabase()
      .from('document_parent_chunks')
      .delete()
      .gte('created_at', '1970-01-01')
    await this.requireSupabase()
      .from('document_pages')
      .delete()
      .gte('created_at', '1970-01-01')
    await this.requireSupabase()
      .from('documents')
      .delete()
      .gte('created_at', '1970-01-01')
  }

  async deleteDocument(id: string): Promise<void> {
    const doc: DocumentRecord | null = await this.getDocument(id)
    if (!doc) return

    if (doc.storage_path) {
      await this.requireSupabase().storage.from('documents').remove([doc.storage_path])
    }

    const { error } = await this.requireSupabase()
      .from('documents')
      .delete()
      .eq('id', id)
    if (error) throw new Error(`Failed to delete document: ${error.message}`)
  }

  async insertPages(
    documentId: string,
    pages: {
      pageIndex: number
      rawMarkdown: string
    }[],
  ): Promise<void> {
    const rows = pages.map((p) => ({
      document_id: documentId,
      page_index: p.pageIndex,
      raw_markdown: p.rawMarkdown,
    }))

    const batchSize = 50
    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize)
      const { error } = await this.requireSupabase().from('document_pages').insert(batch)
      if (error)
        throw new Error(`Failed to insert document pages: ${error.message}`)
    }
  }

  async insertParentChunks(
    documentId: string,
    chunks: ParentChunk[],
  ): Promise<string[]> {
    const rows = chunks.map((c) => ({
      document_id: documentId,
      content: c.content,
      section_path: c.metadata.sectionPath,
      page_numbers: c.metadata.pageNumbers,
      chunk_type: c.metadata.chunkType,
      chunk_index: c.metadata.chunkIndex,
    }))

    const { data, error } = await this.requireSupabase()
      .from('document_parent_chunks')
      .insert(rows)
      .select('id')

    if (error)
      throw new Error(`Failed to insert parent chunks: ${error.message}`)
    return (data as { id: string }[]).map((d) => d.id)
  }

  async insertChildChunks(
    parentChunkIds: string[],
    documentId: string,
    parentChunks: ParentChunk[],
    allChildren: ChildChunk[][],
  ): Promise<void> {
    const rows: Record<string, unknown>[] = []

    for (let i = 0; i < parentChunkIds.length; i++) {
      const parentId = parentChunkIds[i]
      const children = allChildren[i]
      if (!children) continue

      for (const child of children) {
        rows.push({
          parent_chunk_id: parentId,
          document_id: documentId,
          content: child.content,
          child_index: child.childIndex,
          embedding: JSON.stringify(child.embedding),
        })
      }
    }

    // Insert in batches of 50 to avoid payload limits
    const batchSize = 50
    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize)
      const { error } = await this.requireSupabase()
        .from('document_child_chunks')
        .insert(batch)
      if (error)
        throw new Error(`Failed to insert child chunks: ${error.message}`)
    }
  }

  async uploadPdf(filename: string, buffer: Buffer): Promise<string> {
    const path = `pdfs/${Date.now()}-${filename}`
    const { error } = await this.requireSupabase().storage
      .from('documents')
      .upload(path, buffer, { contentType: 'application/pdf' })
    if (error) throw new Error(`Failed to upload PDF: ${error.message}`)
    return path
  }

  async hybridSearch(
    queryEmbedding: number[],
    queryText: string,
    limit: number,
  ): Promise<SearchResult[]> {
    const { data, error } = await this.requireSupabase().rpc('hybrid_search', {
      query_embedding: JSON.stringify(queryEmbedding),
      query_text: queryText,
      match_limit: limit,
      vector_weight: 0.8,
      fts_weight: 0.2,
      rrf_k: 60,
    })

    if (error) throw new Error(`Search failed: ${error.message}`)

    return ((data || []) as Record<string, unknown>[]).map((row) => ({
      parentContent: row.parent_content as string,
      documentName: row.document_name as string,
      sectionPath: row.section_path as string[],
      pageNumbers: row.page_numbers as number[],
      chunkType: row.chunk_type as string,
      score: row.score as number,
    }))
  }
}
