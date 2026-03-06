/**
 * Migrate policy chunks from SQLite (heim-rag.sqlite) to Supabase policy_chunks table.
 *
 * Usage:  npm run migrate:sqlite-to-supabase
 *
 * Requires env vars: OPENAI_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import 'dotenv/config'
import Database from 'better-sqlite3'
import { createClient } from '@supabase/supabase-js'
import { openai } from '@ai-sdk/openai'
import { embedMany } from 'ai'
import { join } from 'path'

const BATCH_SIZE = 100
const DELAY_MS = 500

interface SqliteRow {
  id: string
  text: string
  source_file: string
  policy_title: string
  organisation: string
  version: string
  effective_date: string
  review_date: string
  target_audience: string
  total_pages: number
  section_number: string
  section_title: string
  subsection_number: string
  subsection_title: string
  content_type: string
  page_start: number
  page_end: number
  document_position: number
  breadcrumb: string
  char_count: number
  target_persona: string
}

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const openaiKey = process.env.OPENAI_API_KEY

  if (!supabaseUrl || !supabaseKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  }
  if (!openaiKey) {
    throw new Error('Missing OPENAI_API_KEY')
  }

  const supabase = createClient(supabaseUrl, supabaseKey)

  // 1. Read SQLite rows (skip embedding + sparse_vector)
  const dbPath =
    process.env.SQLITE_DB_PATH || join(process.cwd(), 'heim-rag.sqlite')
  console.log(`Opening SQLite DB: ${dbPath}`)

  const db = new Database(dbPath, { readonly: true })
  const rows = db
    .prepare(
      `SELECT id, text, source_file, policy_title, organisation, version,
              effective_date, review_date, target_audience, total_pages,
              section_number, section_title, subsection_number, subsection_title,
              content_type, page_start, page_end, document_position,
              breadcrumb, char_count, target_persona
       FROM chunks`,
    )
    .all() as SqliteRow[]
  db.close()

  console.log(`Read ${rows.length} rows from SQLite`)

  // 2. Process in batches
  let inserted = 0
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE)
    const batchNum = Math.floor(i / BATCH_SIZE) + 1
    const totalBatches = Math.ceil(rows.length / BATCH_SIZE)

    // Embed texts
    const texts = batch.map((r) => r.text)
    let embeddings: number[][]

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const result = await embedMany({
          model: openai.embedding('text-embedding-3-small'),
          values: texts,
        })
        embeddings = result.embeddings
        break
      } catch (err) {
        console.warn(
          `Embedding attempt ${attempt}/3 failed for batch ${batchNum}:`,
          err instanceof Error ? err.message : err,
        )
        if (attempt === 3) throw err
        await sleep(2000 * attempt)
      }
    }

    // Build Supabase rows
    const supabaseRows = batch.map((row, j) => ({
      source_id: row.id,
      text: row.text,
      embedding: JSON.stringify(embeddings![j]),
      policy_title: row.policy_title,
      organisation: row.organisation,
      version: row.version,
      effective_date: row.effective_date,
      review_date: row.review_date,
      target_audience: row.target_audience,
      total_pages: row.total_pages,
      section_number: row.section_number,
      section_title: row.section_title,
      subsection_number: row.subsection_number,
      subsection_title: row.subsection_title,
      content_type: row.content_type,
      page_start: row.page_start,
      page_end: row.page_end,
      document_position: row.document_position,
      breadcrumb: row.breadcrumb,
      char_count: row.char_count,
      target_persona: row.target_persona,
      source_file: row.source_file,
    }))

    // Insert into Supabase
    const { error } = await supabase
      .from('policy_chunks')
      .upsert(supabaseRows, { onConflict: 'source_id' })

    if (error) {
      console.error(`Batch ${batchNum} insert failed:`, error.message)
      throw error
    }

    inserted += batch.length
    console.log(
      `Batch ${batchNum}/${totalBatches} — inserted ${inserted}/${rows.length}`,
    )

    // Rate-limit delay
    if (i + BATCH_SIZE < rows.length) {
      await sleep(DELAY_MS)
    }
  }

  console.log(`\nMigration complete: ${inserted} rows inserted into Supabase`)
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

main().catch((err) => {
  console.error('Migration failed:', err)
  process.exit(1)
})
