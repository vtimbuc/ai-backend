import { Injectable } from '@nestjs/common'
import { randomUUID } from 'crypto'

export type JobStatus = 'processing' | 'completed' | 'error'

export interface JobEvent {
  type: string
  data: unknown
}

export interface DocumentJob {
  id: string
  status: JobStatus
  events: JobEvent[]
  error?: string
  listeners: Set<(event: JobEvent) => void>
  createdAt: Date
}

@Injectable()
export class DocumentsStore {
  private readonly jobs = new Map<string, DocumentJob>()

  create(): DocumentJob {
    const job: DocumentJob = {
      id: randomUUID(),
      status: 'processing',
      events: [],
      listeners: new Set(),
      createdAt: new Date(),
    }
    this.jobs.set(job.id, job)
    return job
  }

  get(id: string): DocumentJob | undefined {
    return this.jobs.get(id)
  }

  emit(id: string, type: string, data: unknown): void {
    const job = this.jobs.get(id)
    if (!job) return
    const event: JobEvent = { type, data }
    job.events.push(event)
    this.notify(job, event)
  }

  complete(id: string, data: unknown): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.status = 'completed'
    const event: JobEvent = { type: 'completed', data }
    job.events.push(event)
    this.notify(job, event)
  }

  fail(id: string, message: string): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.status = 'error'
    job.error = message
    const event: JobEvent = { type: 'error', data: { message } }
    job.events.push(event)
    this.notify(job, event)
  }

  subscribe(id: string, listener: (event: JobEvent) => void): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.listeners.add(listener)
  }

  unsubscribe(id: string, listener: (event: JobEvent) => void): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.listeners.delete(listener)
  }

  private notify(job: DocumentJob, event: JobEvent): void {
    for (const listener of job.listeners) {
      listener(event)
    }
  }
}
