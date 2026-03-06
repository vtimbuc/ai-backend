import { Injectable } from '@nestjs/common'
import { openai } from '@ai-sdk/openai'
import { embedMany } from 'ai'
import type { ChildChunk } from './document.schemas.js'

const BATCH_SIZE = 100
const MAX_RETRIES = 3
const RETRY_DELAY_MS = 2000

@Injectable()
export class EmbedderService {
  async embedChildren(
    allChildren: ChildChunk[][],
    onProgress?: (done: number, total: number) => void,
  ): Promise<void> {
    const flatList: {
      chunk: ChildChunk
      parentIdx: number
      childIdx: number
    }[] = []
    for (let i = 0; i < allChildren.length; i++) {
      for (let j = 0; j < allChildren[i].length; j++) {
        flatList.push({ chunk: allChildren[i][j], parentIdx: i, childIdx: j })
      }
    }

    const total = flatList.length
    let done = 0

    for (let i = 0; i < flatList.length; i += BATCH_SIZE) {
      const batch = flatList.slice(i, i + BATCH_SIZE)
      const texts = batch.map((item) => item.chunk.content)

      const embeddings = await this.embedWithRetry(texts)

      for (let j = 0; j < batch.length; j++) {
        batch[j].chunk.embedding = embeddings[j]
      }

      done += batch.length
      onProgress?.(done, total)
    }
  }

  async embedQuery(text: string, dimensions?: number): Promise<number[]> {
    const embeddings = await this.embedWithRetry([text])
    const full = embeddings[0]
    if (dimensions && dimensions < full.length) {
      return truncateAndNormalize(full, dimensions)
    }
    return full
  }

  private async embedWithRetry(texts: string[]): Promise<number[][]> {
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const { embeddings } = await embedMany({
          model: openai.embedding('text-embedding-3-small'),
          values: texts,
        })
        return embeddings
      } catch (err) {
        console.warn(
          `Embedding attempt ${attempt}/${MAX_RETRIES} failed: ${err instanceof Error ? err.message : err}`,
        )
        if (attempt === MAX_RETRIES) throw err
        await new Promise((resolve) =>
          setTimeout(resolve, RETRY_DELAY_MS * attempt),
        )
      }
    }
    throw new Error('Embedding failed after all retries')
  }
}

/**
 * Matryoshka truncation: take the first N dimensions and L2-normalize.
 * Valid for text-embedding-3-small/large which use MRL training.
 */
function truncateAndNormalize(vec: number[], dims: number): number[] {
  const truncated = vec.slice(0, dims)
  let norm = 0
  for (const v of truncated) norm += v * v
  norm = Math.sqrt(norm)
  if (norm === 0) return truncated
  return truncated.map((v) => v / norm)
}
