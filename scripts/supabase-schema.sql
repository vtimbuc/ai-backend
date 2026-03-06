-- Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- Flat policy_chunks table mirroring SQLite columns + pgvector embedding
CREATE TABLE IF NOT EXISTS policy_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id TEXT UNIQUE NOT NULL,
  text TEXT NOT NULL,
  embedding vector(1536) NOT NULL,
  fts TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', text)) STORED,

  -- Policy metadata
  policy_title TEXT NOT NULL,
  organisation TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  effective_date TEXT NOT NULL DEFAULT '',
  review_date TEXT NOT NULL DEFAULT '',
  target_audience TEXT NOT NULL DEFAULT '',
  total_pages INTEGER NOT NULL DEFAULT 0,

  -- Section metadata
  section_number TEXT NOT NULL DEFAULT '',
  section_title TEXT NOT NULL DEFAULT '',
  subsection_number TEXT NOT NULL DEFAULT '',
  subsection_title TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL DEFAULT 'unknown',

  -- Page & position
  page_start INTEGER NOT NULL DEFAULT 0,
  page_end INTEGER NOT NULL DEFAULT 0,
  document_position REAL NOT NULL DEFAULT 0,
  breadcrumb TEXT NOT NULL DEFAULT '',
  char_count INTEGER NOT NULL DEFAULT 0,

  -- Targeting
  target_persona TEXT NOT NULL DEFAULT 'all_staff',
  source_file TEXT NOT NULL DEFAULT '',

  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- HNSW index for fast approximate nearest-neighbour search
CREATE INDEX IF NOT EXISTS idx_policy_chunks_embedding
  ON policy_chunks USING hnsw (embedding vector_cosine_ops);

-- GIN index for full-text search
CREATE INDEX IF NOT EXISTS idx_policy_chunks_fts
  ON policy_chunks USING gin (fts);

-- B-tree indexes for common filters
CREATE INDEX IF NOT EXISTS idx_policy_chunks_content_type
  ON policy_chunks (content_type);
CREATE INDEX IF NOT EXISTS idx_policy_chunks_policy_title
  ON policy_chunks (policy_title);
CREATE INDEX IF NOT EXISTS idx_policy_chunks_target_persona
  ON policy_chunks (target_persona);

-- ------------------------------------------------------------
-- hybrid_search RPC: Reciprocal Rank Fusion (vector + FTS)
-- Returns columns matching the SearchResult interface
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION hybrid_search(
  query_embedding vector(1536),
  query_text TEXT,
  match_limit INTEGER DEFAULT 5,
  vector_weight REAL DEFAULT 0.7,
  fts_weight REAL DEFAULT 0.3,
  rrf_k INTEGER DEFAULT 60
)
RETURNS TABLE (
  parent_content TEXT,
  document_name TEXT,
  section_path TEXT[],
  page_numbers INTEGER[],
  chunk_type TEXT,
  score REAL
)
LANGUAGE sql STABLE
AS $$
  WITH vector_ranked AS (
    SELECT
      id,
      text,
      policy_title,
      breadcrumb,
      content_type,
      page_start,
      page_end,
      ROW_NUMBER() OVER (ORDER BY embedding <=> query_embedding) AS rank_ix
    FROM policy_chunks
    ORDER BY embedding <=> query_embedding
    LIMIT match_limit * 4
  ),
  fts_ranked AS (
    SELECT
      id,
      text,
      policy_title,
      breadcrumb,
      content_type,
      page_start,
      page_end,
      ROW_NUMBER() OVER (ORDER BY ts_rank_cd(fts, websearch_to_tsquery('english', query_text)) DESC) AS rank_ix
    FROM policy_chunks
    WHERE fts @@ websearch_to_tsquery('english', query_text)
    ORDER BY ts_rank_cd(fts, websearch_to_tsquery('english', query_text)) DESC
    LIMIT match_limit * 4
  ),
  combined AS (
    SELECT
      COALESCE(v.id, f.id) AS id,
      COALESCE(v.text, f.text) AS text,
      COALESCE(v.policy_title, f.policy_title) AS policy_title,
      COALESCE(v.breadcrumb, f.breadcrumb) AS breadcrumb,
      COALESCE(v.content_type, f.content_type) AS content_type,
      COALESCE(v.page_start, f.page_start) AS page_start,
      COALESCE(v.page_end, f.page_end) AS page_end,
      COALESCE(vector_weight / (rrf_k + v.rank_ix), 0.0) +
      COALESCE(fts_weight    / (rrf_k + f.rank_ix), 0.0) AS rrf_score
    FROM vector_ranked v
    FULL OUTER JOIN fts_ranked f ON v.id = f.id
  )
  SELECT
    c.text AS parent_content,
    c.policy_title AS document_name,
    string_to_array(c.breadcrumb, ' > ') AS section_path,
    ARRAY(SELECT generate_series(c.page_start, GREATEST(c.page_end, c.page_start))) AS page_numbers,
    c.content_type AS chunk_type,
    c.rrf_score::REAL AS score
  FROM combined c
  ORDER BY c.rrf_score DESC
  LIMIT match_limit;
$$;
