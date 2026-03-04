import { z } from 'zod'

// OpenAI Structured Outputs does not support oneOf/discriminatedUnion,
// so we use a single flat object with a type enum and nullable fields
// for type-specific properties. Grouped into 3 UI rendering patterns
// (alert, referral, task) instead of 11 clinical categories.
export const inlineActionSchema = z
  .object({
    type: z
      .enum(['alert', 'referral', 'task'])
      .describe(
        'The action type: alert (banner), referral (card), task (checklist item)',
      ),
    reason: z
      .string()
      .describe('How this action relates to the parent section content'),
    priority: z.enum(['urgent', 'routine', 'informational']),
    citationIndices: z
      .array(z.number().int().min(0))
      .describe('Indices into the RAG results array that support this action'),

    // alert fields (nullable)
    severity: z
      .enum(['critical', 'high', 'medium', 'low'])
      .nullable()
      .describe('Alert severity level (alert only)'),
    alertCategory: z
      .enum([
        'escalation',
        'safeguarding',
        'missing_assessment',
        'clinical_risk',
        'medication_risk',
      ])
      .nullable()
      .describe('Alert category (alert only)'),
    pathway: z
      .string()
      .nullable()
      .describe(
        'Escalation route, e.g. 999, GP urgent, A&E, MASH (alert only)',
      ),

    // referral fields (nullable)
    service: z
      .string()
      .nullable()
      .describe('Specialist service or team to refer to (referral only)'),
    urgency: z
      .string()
      .nullable()
      .describe(
        'Referral urgency, e.g. urgent, routine, 2-week wait (referral only)',
      ),
    keyInformation: z
      .string()
      .nullable()
      .describe('Key clinical information for the referral (referral only)'),

    // task fields (nullable)
    taskCategory: z
      .enum([
        'follow_up',
        'communication',
        'equipment',
        'prescribing',
        'admin',
        'patient_education',
      ])
      .nullable()
      .describe('Task sub-category (task only)'),
    label: z.string().nullable().describe('Short actionable text (task only)'),
    detail: z
      .string()
      .nullable()
      .describe(
        'Specifics: medication info, equipment item, recipient, etc. (task only)',
      ),
    timeframe: z
      .string()
      .nullable()
      .describe('When this task should happen (task only)'),
  })
  .describe(
    'An inline action. Populate the fields relevant to the chosen type; set irrelevant fields to null.',
  )

export type InlineAction = z.infer<typeof inlineActionSchema>

const clinicalSection = z.object({
  content: z
    .string()
    .nullable()
    .describe('Narrative clinical content for this section'),
  citationIndices: z
    .array(z.number().int().min(0))
    .describe('Indices into the RAG results array relevant to this section'),
  actions: z
    .array(inlineActionSchema)
    .describe('Contextual actions arising from this section'),
})

const medicationEntry = z.object({
  name: z.string().nullable().describe('Medication name'),
  dose: z.string().nullable().describe('Dose and units'),
  route: z.string().nullable().describe('Route of administration'),
  frequency: z.string().nullable().describe('Frequency'),
  duration: z.string().nullable().describe('Duration'),
  action: z
    .enum(['continued', 'started', 'stopped', 'changed', 'reviewed'])
    .describe('What happened with this medication'),
})

const medicationsSection = z.object({
  entries: z.array(medicationEntry).nullable().describe('Medication entries'),
  citationIndices: z
    .array(z.number().int().min(0))
    .describe('Indices into the RAG results array relevant to medications'),
  actions: z.array(inlineActionSchema).describe('Medication-related actions'),
})

export const homeVisitNoteSchema = z.object({
  visitContext: clinicalSection.describe(
    'Visit type, setting, who was present',
  ),
  presentingComplaint: clinicalSection.describe('Main reason for the visit'),
  historyOfPresentIllness: clinicalSection.describe(
    'Symptom history, timing, context',
  ),
  backgroundHistory: clinicalSection.describe(
    'Relevant past medical and social history',
  ),
  examinationFindings: clinicalSection.describe(
    'Objective findings, vitals, observations',
  ),
  assessment: clinicalSection.describe(
    'Clinical impression, risk stratification',
  ),
  medications: medicationsSection.describe('Medications discussed or changed'),
  plan: clinicalSection.describe(
    'Management plan, investigations, immediate next steps',
  ),
  safeguarding: clinicalSection.describe(
    'Safeguarding concerns and observations',
  ),
  safetyNetting: clinicalSection.describe(
    'Warning signs advice given to patient or carer',
  ),
  additionalNotes: clinicalSection.describe(
    'Transcript quality issues, contradictions, other notes',
  ),
})

export type HomeVisitNote = z.infer<typeof homeVisitNoteSchema>
export type MedicationEntry = z.infer<typeof medicationEntry>
