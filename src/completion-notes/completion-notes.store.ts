import { Injectable } from '@nestjs/common'
import { randomUUID } from 'crypto'
import type { CompletionNote } from './completion-note.schema'

export type JobStatus = 'processing' | 'completed' | 'error'

export interface JobEvent {
  type: 'partial' | 'final' | 'error'
  data: unknown
}

export interface Job {
  id: string
  status: JobStatus
  transcription: string
  partials: unknown[]
  result?: CompletionNote
  error?: string
  listeners: Set<(event: JobEvent) => void>
  createdAt: Date
}

@Injectable()
export class CompletionNotesStore {
  private readonly jobs = new Map<string, Job>()

  create(transcription: string): Job {
    const job: Job = {
      id: randomUUID(),
      status: 'processing',
      transcription,
      partials: [],
      listeners: new Set(),
      createdAt: new Date(),
    }
    this.jobs.set(job.id, job)
    return job
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id)
  }

  addPartial(id: string, partial: unknown): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.partials.push(partial)
    this.notify(job, { type: 'partial', data: partial })
  }

  complete(id: string, result: CompletionNote): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.status = 'completed'
    job.result = result
    this.notify(job, { type: 'final', data: result })
  }

  fail(id: string, error: string): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.status = 'error'
    job.error = error
    this.notify(job, { type: 'error', data: { message: error } })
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

  private notify(job: Job, event: JobEvent): void {
    for (const listener of job.listeners) {
      listener(event)
    }
  }
}
