import { Injectable } from '@nestjs/common'
import { randomUUID } from 'crypto'
import type {
  AppointmentNoteResult,
  Step1Extraction,
  Step2Actions,
  Step3Compliance,
} from './appointment-note.schema'

export type JobStatus = 'processing' | 'completed' | 'error'

export type JobEventType = 'partial' | 'final' | 'error'

export interface JobEvent {
  type: JobEventType
  data: unknown
}

export interface AppointmentJob {
  id: string
  status: JobStatus
  transcription?: string
  ragResults?: unknown[]
  partials: unknown[]
  step1Result?: Step1Extraction
  step2Result?: Step2Actions
  step3Result?: Step3Compliance
  result?: AppointmentNoteResult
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

  setTranscript(id: string, transcription: string): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.transcription = transcription
  }

  setRagResults(id: string, results: unknown[]): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.ragResults = results
  }

  addPartial(id: string, partial: unknown): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.partials.push(partial)
    this.notify(job, { type: 'partial', data: partial })
  }

  completeStep1(id: string, result: Step1Extraction): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.step1Result = result
  }

  completeStep2(id: string, result: Step2Actions): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.step2Result = result
  }

  completeStep3(id: string, result: Step3Compliance): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.step3Result = result
  }

  complete(id: string): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.status = 'completed'
    job.result = {
      step1: job.step1Result!,
      step2: job.step2Result!,
      step3: job.step3Result,
    }
    this.notify(job, { type: 'final', data: job.result })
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
