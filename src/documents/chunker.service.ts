import { Injectable } from '@nestjs/common'
import type { ParentChunk, ChildChunk } from './document.schemas.js'

const PARENT_MAX_TOKENS = 1500
const CHILD_TARGET_TOKENS = 400
const CHILD_OVERLAP_TOKENS = 200

// Rough token estimate: ~4 chars per token
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

@Injectable()
export class ChunkerService {
  createChunks(
    markdown: string,
    documentId: string,
    documentName: string,
  ): { parents: ParentChunk[]; children: ChildChunk[][] } {
    const parents = this.createParentChunks(markdown, documentId, documentName)
    const children = parents.map((parent) =>
      this.createChildChunks(parent.content),
    )
    return { parents, children }
  }

  private createParentChunks(
    markdown: string,
    documentId: string,
    documentName: string,
  ): ParentChunk[] {
    const sections = this.splitBySections(markdown)
    const parents: ParentChunk[] = []
    let chunkIndex = 0

    for (const section of sections) {
      const chunkType = this.detectChunkType(section.content)

      if (estimateTokens(section.content) <= PARENT_MAX_TOKENS) {
        parents.push({
          content: section.content,
          metadata: {
            documentId,
            documentName,
            sectionPath: section.path,
            pageNumbers: section.pageNumbers,
            chunkType,
            chunkIndex: chunkIndex++,
          },
        })
      } else {
        // Split large sections into sub-sections by ### headings
        const subSections = this.splitBySubHeadings(
          section.content,
          section.path,
        )
        for (const sub of subSections) {
          parents.push({
            content: sub.content,
            metadata: {
              documentId,
              documentName,
              sectionPath: sub.path,
              pageNumbers: section.pageNumbers,
              chunkType: this.detectChunkType(sub.content),
              chunkIndex: chunkIndex++,
            },
          })
        }
      }
    }

    return parents
  }

  private splitBySections(
    markdown: string,
  ): Array<{ content: string; path: string[]; pageNumbers: number[] }> {
    const lines = markdown.split('\n')
    const sections: Array<{
      content: string
      path: string[]
      pageNumbers: number[]
    }> = []
    let currentContent: string[] = []
    let currentPath: string[] = []
    let pageNum = 1

    for (const line of lines) {
      if (line === '---') {
        pageNum++
        continue
      }

      const h2Match = line.match(/^## (.+)$/)
      if (h2Match) {
        if (currentContent.length > 0) {
          sections.push({
            content: currentContent.join('\n').trim(),
            path: currentPath.length > 0 ? [...currentPath] : ['Introduction'],
            pageNumbers: [pageNum],
          })
        }
        currentContent = [line]
        currentPath = [h2Match[1]]
        continue
      }

      // Diagram blocks become their own section
      const diagramMatch = line.match(/^\[DIAGRAM: (.+?)\]/)
      if (diagramMatch) {
        if (currentContent.length > 0) {
          sections.push({
            content: currentContent.join('\n').trim(),
            path: currentPath.length > 0 ? [...currentPath] : ['Introduction'],
            pageNumbers: [pageNum],
          })
        }
        // Collect diagram content until next section
        currentContent = [line]
        currentPath = [...currentPath.slice(0, 1), diagramMatch[1]]
        continue
      }

      currentContent.push(line)
    }

    if (currentContent.length > 0) {
      sections.push({
        content: currentContent.join('\n').trim(),
        path: currentPath.length > 0 ? [...currentPath] : ['Introduction'],
        pageNumbers: [pageNum],
      })
    }

    // Filter empty sections
    return sections.filter((s) => s.content.length > 0)
  }

  private splitBySubHeadings(
    content: string,
    parentPath: string[],
  ): Array<{ content: string; path: string[] }> {
    const lines = content.split('\n')
    const parts: Array<{ content: string; path: string[] }> = []
    let current: string[] = []
    let currentPath = [...parentPath]

    for (const line of lines) {
      const h3Match = line.match(/^### (.+)$/)
      if (h3Match) {
        if (current.length > 0) {
          parts.push({
            content: current.join('\n').trim(),
            path: [...currentPath],
          })
        }
        current = [line]
        currentPath = [...parentPath, h3Match[1]]
        continue
      }
      current.push(line)
    }

    if (current.length > 0) {
      parts.push({
        content: current.join('\n').trim(),
        path: [...currentPath],
      })
    }

    // If splitting didn't help (no ### headings found), split by paragraph
    if (parts.length <= 1 && estimateTokens(content) > PARENT_MAX_TOKENS) {
      return this.splitByParagraphs(content, parentPath)
    }

    return parts.filter((p) => p.content.length > 0)
  }

  private splitByParagraphs(
    content: string,
    parentPath: string[],
  ): Array<{ content: string; path: string[] }> {
    const paragraphs = content.split(/\n\n+/)
    const parts: Array<{ content: string; path: string[] }> = []
    let current: string[] = []
    let currentTokens = 0

    for (const para of paragraphs) {
      const paraTokens = estimateTokens(para)
      if (
        currentTokens + paraTokens > PARENT_MAX_TOKENS &&
        current.length > 0
      ) {
        parts.push({
          content: current.join('\n\n').trim(),
          path: [...parentPath],
        })
        current = [para]
        currentTokens = paraTokens
      } else {
        current.push(para)
        currentTokens += paraTokens
      }
    }

    if (current.length > 0) {
      parts.push({
        content: current.join('\n\n').trim(),
        path: [...parentPath],
      })
    }

    return parts
  }

  createChildChunks(parentContent: string): ChildChunk[] {
    const tokens = estimateTokens(parentContent)
    if (tokens <= CHILD_TARGET_TOKENS) {
      return [{ content: parentContent, childIndex: 0 }]
    }

    const children: ChildChunk[] = []
    const words = parentContent.split(/\s+/)
    const wordsPerChunk = Math.ceil((CHILD_TARGET_TOKENS * 4) / 5) // ~5 chars per word avg
    const overlapWords = Math.ceil((CHILD_OVERLAP_TOKENS * 4) / 5)
    let start = 0
    let childIndex = 0

    while (start < words.length) {
      const end = Math.min(start + wordsPerChunk, words.length)
      const chunk = words.slice(start, end).join(' ')

      children.push({ content: chunk, childIndex: childIndex++ })

      if (end >= words.length) break
      start = end - overlapWords
    }

    return children
  }

  private detectChunkType(
    content: string,
  ): 'text' | 'table' | 'procedure' | 'diagram' {
    if (content.includes('[DIAGRAM:')) return 'diagram'
    if (content.includes('|') && content.includes('---')) return 'table'
    if (/^\s*\d+\.\s/m.test(content)) return 'procedure'
    return 'text'
  }
}
