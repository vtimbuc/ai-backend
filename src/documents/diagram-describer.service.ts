import { Injectable } from '@nestjs/common'
import { openai } from '@ai-sdk/openai'
import { generateText } from 'ai'
import type { ExtractedImage, DiagramDescription } from './document.schemas.js'

const VISION_PROMPT = `You are analysing a visual element from an NHS clinical document.
Describe this image in detail for use in a search index:

- If it's a FLOWCHART: describe each step, decision point, arrow/connection, and outcome path
- If it's a PROCESS DIAGRAM: describe the sequence, stages, and relationships
- If it's a TABLE rendered as image: extract all cell content as structured text
- If it's a FORM: describe each field, label, and any instructions
- If it's a CLINICAL DIAGRAM: describe anatomical references, measurement points, scales

Use UK clinical terminology. Be thorough — this description will be used for policy compliance searches.`

@Injectable()
export class DiagramDescriberService {
  async describe(images: ExtractedImage[]): Promise<DiagramDescription[]> {
    const descriptions: DiagramDescription[] = []

    for (const image of images) {
      try {
        const imageBuffer = Buffer.from(image.data, 'base64')

        const { text } = await generateText({
          model: openai('gpt-4.1'),
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: VISION_PROMPT },
                { type: 'image', image: imageBuffer },
              ],
            },
          ],
          temperature: 0,
        })

        descriptions.push({
          pageIndex: image.pageIndex,
          label: image.label,
          description: text,
        })
      } catch (err) {
        console.warn(
          `Failed to describe image "${image.label}" on page ${image.pageIndex}: ${err instanceof Error ? err.message : err}`,
        )
        descriptions.push({
          pageIndex: image.pageIndex,
          label: image.label,
          description: `[Image: ${image.label} — description unavailable]`,
        })
      }
    }

    return descriptions
  }
}
