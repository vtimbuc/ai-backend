import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { DoclingResult } from './document.schemas.js'

const TIMEOUT_MS = 5 * 60 * 1000 // 5 minutes
const MAX_RETRIES = 1

@Injectable()
export class DoclingService {
  private readonly serviceUrl: string

  constructor(private readonly config: ConfigService) {
    this.serviceUrl =
      this.config.get<string>('DOCLING_SERVICE_URL') || 'http://localhost:5002'
  }

  async convert(pdfBuffer: Buffer, filename: string): Promise<DoclingResult> {
    const url = `${this.serviceUrl}/convert`

    for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
      try {
        const formData = new FormData()
        const blob = new Blob([new Uint8Array(pdfBuffer)], {
          type: 'application/pdf',
        })
        formData.append('file', blob, filename)

        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS)

        const response = await fetch(url, {
          method: 'POST',
          body: formData,
          signal: controller.signal,
        })

        clearTimeout(timeout)

        if (!response.ok) {
          const body = await response.text()
          throw new Error(
            `Docling service returned ${response.status}: ${body}`,
          )
        }

        const data = await response.json()
        return data as DoclingResult
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)

        if (attempt > MAX_RETRIES) {
          throw new Error(
            `Docling service failed after ${attempt} attempts: ${message}`,
          )
        }

        console.warn(
          `Docling service attempt ${attempt} failed: ${message}. Retrying...`,
        )
      }
    }

    // Unreachable but satisfies TypeScript
    throw new Error('Docling service failed')
  }

  async isAvailable(): Promise<boolean> {
    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 3000)
      const response = await fetch(`${this.serviceUrl}/health`, {
        signal: controller.signal,
      })
      clearTimeout(timeout)
      return response.ok
    } catch {
      return false
    }
  }
}
