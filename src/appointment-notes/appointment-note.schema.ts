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

// --- Visit Summary ---

const visitSummarySchema = z.object({
  oneLiner: z
    .string()
    .describe(
      'Single sentence summarising who, why, and the key outcome of the visit',
    ),
  urgencyLevel: z
    .enum(['emergency', 'urgent', 'soon', 'routine'])
    .describe('Overall urgency classification for this visit'),
  urgencyRationale: z
    .string()
    .describe('Brief explanation of why this urgency level was assigned'),
  keyFindings: z
    .array(z.string())
    .describe('Top 3-5 findings in priority order'),
  immediateActionsRequired: z
    .boolean()
    .describe('Whether any actions require immediate attention'),
})

// --- Policy Reference ---

const policyReferenceSchema = z.object({
  citationIndex: z
    .number()
    .int()
    .min(0)
    .describe('Index into the RAG results array'),
  relevance: z
    .string()
    .describe('One sentence explaining why this policy is relevant here'),
  complianceStatus: z
    .enum(['compliant', 'gap_identified', 'not_applicable'])
    .describe(
      'Whether practice aligns with policy, a gap was found, or the policy is informational only',
    ),
})

// --- Clinical Sections ---

const clinicalSection = z.object({
  content: z
    .string()
    .nullable()
    .describe('Narrative clinical content for this section'),
  citationIndices: z
    .array(z.number().int().min(0))
    .describe('Indices into the RAG results array relevant to this section'),
  policyReferences: z
    .array(policyReferenceSchema)
    .describe(
      'Rich policy references with relevance explanations and compliance status',
    ),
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
  policyReferences: z
    .array(policyReferenceSchema)
    .describe(
      'Rich policy references with relevance explanations and compliance status',
    ),
  actions: z.array(inlineActionSchema).describe('Medication-related actions'),
})

// --- Action Summary ---

const actionSummaryItemSchema = z.object({
  type: z
    .enum(['alert', 'referral', 'task'])
    .describe('Action type matching the inline action types'),
  priority: z.enum(['urgent', 'routine', 'informational']),
  summary: z.string().describe('Concise description of the action'),
  timeframe: z
    .string()
    .nullable()
    .describe('When this action should be completed'),
  sourceSection: z
    .string()
    .describe(
      'Key of the clinical section that triggered this action (e.g. "assessment", "plan")',
    ),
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
  pathway: z.string().nullable().describe('Escalation route (alert only)'),

  // referral fields (nullable)
  service: z
    .string()
    .nullable()
    .describe('Specialist service or team (referral only)'),
  urgency: z.string().nullable().describe('Referral urgency (referral only)'),
  keyInformation: z
    .string()
    .nullable()
    .describe('Key clinical information (referral only)'),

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
  detail: z.string().nullable().describe('Specifics (task only)'),
})

const actionSummarySectionSchema = z.object({
  totalCount: z.number().int().min(0).describe('Total number of actions'),
  urgentCount: z
    .number()
    .int()
    .min(0)
    .describe('Number of actions with urgent priority'),
  items: z
    .array(actionSummaryItemSchema)
    .describe('All actions consolidated from all clinical sections'),
})

// --- Contact Entry ---

const contactEntrySchema = z.object({
  role: z
    .string()
    .describe(
      'Role or service name, e.g. "Tissue Viability Nurse", "MASH Referral Line"',
    ),
  relevance: z.string().describe('Why this contact is relevant to this visit'),
  citationIndices: z
    .array(z.number().int().min(0))
    .describe(
      'Indices into the RAG results array that contain the actual contact details',
    ),
})

// --- Email Draft ---

const emailDraftSchema = z.object({
  purpose: z
    .enum([
      'referral',
      'escalation',
      'follow_up',
      'handover',
      'equipment_request',
      'safeguarding',
    ])
    .describe('Purpose of this email'),
  recipientRole: z
    .string()
    .describe(
      'Role title of the intended recipient, e.g. "District Nursing Team Lead"',
    ),
  subject: z
    .string()
    .describe(
      'Email subject line, format: "[Urgent/Routine] [Purpose] - Community Nursing Home Visit"',
    ),
  body: z
    .string()
    .describe(
      'Full email body with PII placeholders like [Patient Name], [Patient NHS Number], [Patient DOB]',
    ),
  priority: z.enum(['urgent', 'routine']).describe('Email priority level'),
  citationIndices: z
    .array(z.number().int().min(0))
    .describe('Indices into the RAG results array referenced in this email'),
  relatedContactIndices: z
    .array(z.number().int().min(0))
    .describe('Indices into the contacts array for the recipient'),
})

// --- Follow-Up Timeline ---

const followUpTimelineEntrySchema = z.object({
  timeframe: z
    .string()
    .describe(
      'When this should happen, e.g. "Immediately", "Within 24 hours", "Next 7 days"',
    ),
  sortOrder: z
    .number()
    .int()
    .min(0)
    .max(7)
    .describe(
      'Sort priority: 0=immediate, 1=same day, 2=24hrs, 3=48hrs, 4=1 week, 5=2 weeks, 6=1 month, 7=routine',
    ),
  description: z.string().describe('What needs to happen'),
  owner: z
    .string()
    .describe('Role title responsible, e.g. "Community Nurse", "GP"'),
  type: z
    .enum(['alert', 'referral', 'task'])
    .describe('Type of follow-up action'),
})

const followUpTimelineSchema = z.object({
  entries: z
    .array(followUpTimelineEntrySchema)
    .describe('Chronological list of follow-up actions ordered by sortOrder'),
})

// --- Root Schema ---

export const homeVisitNoteSchema = z.object({
  // Streams first — practitioner sees urgency immediately
  visitSummary: visitSummarySchema.describe(
    'Quick-glance visit summary with urgency level and key findings',
  ),

  // Clinical sections — unchanged order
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

  // Actionable output sections — stream after clinical content
  actionSummary: actionSummarySectionSchema.describe(
    'Consolidated dashboard of all actions from all sections',
  ),
  contacts: z
    .array(contactEntrySchema)
    .describe('Relevant service contacts identified from RAG policies'),
  emailDrafts: z
    .array(emailDraftSchema)
    .describe('Prefilled email drafts for referrals and communications'),
  followUpTimeline: followUpTimelineSchema.describe(
    'Chronological timeline of all follow-up actions',
  ),
})

export type HomeVisitNote = z.infer<typeof homeVisitNoteSchema>
export type MedicationEntry = z.infer<typeof medicationEntry>
export type VisitSummary = z.infer<typeof visitSummarySchema>
export type PolicyReference = z.infer<typeof policyReferenceSchema>
export type ActionSummaryItem = z.infer<typeof actionSummaryItemSchema>
export type ActionSummarySection = z.infer<typeof actionSummarySectionSchema>
export type ContactEntry = z.infer<typeof contactEntrySchema>
export type EmailDraft = z.infer<typeof emailDraftSchema>
export type FollowUpTimeline = z.infer<typeof followUpTimelineSchema>
