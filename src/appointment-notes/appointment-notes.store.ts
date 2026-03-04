import { Injectable } from '@nestjs/common'
import { randomUUID } from 'crypto'
import type { HomeVisitNote } from './appointment-note.schema'

export type JobStatus = 'processing' | 'completed' | 'error'

export type JobStage =
  | 'transcribing'
  | 'searching_policies'
  | 'generating_note'
  | 'complete'

export interface JobEvent {
  type:
    | 'stage_change'
    | 'transcript'
    | 'rag_results'
    | 'partial'
    | 'final'
    | 'error'
  data: unknown
}

export interface AppointmentJob {
  id: string
  status: JobStatus
  stage: JobStage
  transcription?: string
  ragResults?: unknown[]
  partials: unknown[]
  result?: HomeVisitNote
  error?: string
  listeners: Set<(event: JobEvent) => void>
  createdAt: Date
}

@Injectable()
export class AppointmentNotesStore {
  private readonly jobs = new Map<string, AppointmentJob>()

  create(): AppointmentJob {
    const job: AppointmentJob = {
      id: randomUUID(),
      status: 'processing',
      stage: 'transcribing',
      partials: [],
      listeners: new Set(),
      createdAt: new Date(),
    }
    this.jobs.set(job.id, job)
    return job
  }

  get(id: string): AppointmentJob | undefined {
    return this.jobs.get(id)
  }

  setStage(id: string, stage: JobStage): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.stage = stage
    this.notify(job, { type: 'stage_change', data: { stage } })
  }

  setTranscript(id: string, transcription: string): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.transcription = transcription
    this.notify(job, { type: 'transcript', data: { transcription } })
  }

  emitRagResults(id: string, results: unknown[]): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.ragResults = results
    this.notify(job, { type: 'rag_results', data: { results } })
  }

  addPartial(id: string, partial: unknown): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.partials.push(partial)
    this.notify(job, { type: 'partial', data: partial })
  }

  complete(id: string, result: HomeVisitNote): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.status = 'completed'
    job.stage = 'complete'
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

  private notify(job: AppointmentJob, event: JobEvent): void {
    for (const listener of job.listeners) {
      listener(event)
    }
  }
}
