import { z } from 'zod'

const formDataEntrySchema = z.object({
  key: z.string().describe('Form field name'),
  value: z.string().describe('Form field value as a string'),
})

const formDataSchema = z
  .array(formDataEntrySchema)
  .describe('Key-value pairs for form fields')

const ragCitationSchema = z.object({
  citationIndex: z
    .number()
    .int()
    .min(0)
    .describe('Index of the RAG excerpt used'),
  documentName: z.string().describe('Name of the source policy or SOP'),
  sectionPath: z
    .array(z.string())
    .describe('Section path from the RAG document if available'),
  pageNumbers: z
    .array(z.number().int())
    .describe('Page numbers from the RAG document if available'),
  exactQuote: z
    .string()
    .describe(
      'Short verbatim quote from the policy or SOP supporting the action or audit finding',
    ),
})

const transcriptEvidenceSchema = z.object({
  quote: z
    .string()
    .describe('Short relevant verbatim snippet from the transcript'),
  speaker: z
    .string()
    .nullable()
    .describe('Speaker if identifiable, otherwise null'),
})

const quickActionSchema = z.object({
  type: z
    .enum([
      'phone_call',
      'email',
      'sms',
      'book_follow_up',
      'submit_form',
      'copy_text',
      'manual',
    ])
    .describe('UI action type'),
  label: z.string().describe('Short action label for the UI'),
  requiresClinicianReview: z
    .literal(true)
    .describe('All outbound actions must require clinician review'),
  recipientName: z
    .string()
    .nullable()
    .describe('Recipient or service name if known'),
  phoneNumber: z
    .string()
    .nullable()
    .describe(
      'Phone number for phone_call or sms. Must only be included if explicitly available from trusted input or RAG.',
    ),
  emailAddress: z
    .string()
    .nullable()
    .describe(
      'Email address for email actions. Must only be included if explicitly available from trusted input or RAG.',
    ),
  emailSubject: z
    .string()
    .nullable()
    .describe('Prefilled email subject for email actions'),
  emailBody: z
    .string()
    .nullable()
    .describe('Prefilled email body for email actions'),
  smsBody: z
    .string()
    .nullable()
    .describe('Prefilled SMS message for sms actions'),
  followUpDays: z
    .number()
    .int()
    .nullable()
    .describe('Days until follow-up for book_follow_up actions'),
  formName: z
    .string()
    .nullable()
    .describe('Display name of the form for submit_form actions'),
  formSlug: z
    .string()
    .nullable()
    .describe('Internal workflow or form key if available'),
  formData: formDataSchema
    .nullable()
    .describe('Prefilled form payload for submit_form actions'),
  textToCopy: z
    .string()
    .nullable()
    .describe('Text for copy_text or manual actions'),
  contactStatus: z
    .enum(['prefilled', 'missing', 'not_required'])
    .describe(
      'Whether recipient contact details were available for this action',
    ),
})

const patientDemographicsSchema = z.object({
  name: z.string().nullable().describe('Patient name if mentioned'),
  dob: z.string().nullable().describe('Date of birth if mentioned'),
  nhsNumber: z
    .string()
    .nullable()
    .describe('The 10-digit NHS number if mentioned'),
  address: z.string().nullable().describe('Patient home address if mentioned'),
  ageOrAgeBracket: z
    .string()
    .nullable()
    .describe('Age or age bracket if mentioned'),
  gender: z.string().nullable().describe('Gender if mentioned'),
  livingArrangement: z
    .string()
    .nullable()
    .describe('Lives alone, with family, with carer, care home, etc.'),
  mobilityStatus: z.string().nullable().describe('Mobility level if mentioned'),
  communicationNeeds: z
    .string()
    .nullable()
    .describe('Language, hearing, cognitive, or communication barriers'),
})

const visitMetadataSchema = z.object({
  visitType: z
    .enum(['scheduled', 'unscheduled', 'urgent', 'follow_up'])
    .describe('Type of appointment'),
  presentPersons: z
    .array(z.string())
    .describe('Roles present: patient, carer, family member, staff, etc.'),
  visitDuration: z
    .string()
    .nullable()
    .describe('Approximate duration if explicitly mentioned'),
  practitionerName: z
    .string()
    .nullable()
    .describe('Name of the practitioner if explicitly stated'),
  practitionerRoleOrTeam: z
    .string()
    .nullable()
    .describe(
      'Practitioner role or team if explicitly stated, e.g. Registered Nurse, District Nursing Team',
    ),
  contactExtension: z
    .string()
    .nullable()
    .describe('Practitioner contact extension or number if explicitly stated'),
})

const soapNoteSchema = z.object({
  subjective: z
    .string()
    .nullable()
    .describe(
      'Patient-reported symptoms, concerns, history, and other subjective details',
    ),
  objective: z
    .string()
    .nullable()
    .describe(
      'Examination findings, observations, measurements, and objective findings',
    ),
  assessment: z
    .string()
    .nullable()
    .describe('Clinical impression explicitly stated in the transcript'),
  plan: z
    .string()
    .nullable()
    .describe('Actions or next steps explicitly discussed in the transcript'),
})

const vitalSignSchema = z.object({
  name: z.string().describe('Vital sign name, e.g. BP, HR, SpO2, Temp'),
  value: z.string().describe('Recorded value with units'),
  interpretation: z
    .enum(['normal', 'abnormal', 'critical', 'not_assessed'])
    .describe('Clinical interpretation'),
})

const medicationEntrySchema = z.object({
  name: z.string().nullable().describe('Medication name'),
  dose: z.string().nullable().describe('Dose and units'),
  route: z.string().nullable().describe('Route of administration'),
  frequency: z.string().nullable().describe('Frequency'),
  duration: z.string().nullable().describe('Duration'),
  action: z
    .enum(['continued', 'started', 'stopped', 'changed', 'reviewed'])
    .describe('What happened with this medication'),
})

const socialContextSchema = z.object({
  safeguardingConcerns: z
    .string()
    .nullable()
    .describe('Any safeguarding concerns identified'),
  socialIsolation: z.boolean().nullable().describe('Signs of social isolation'),
  carerStress: z
    .boolean()
    .nullable()
    .describe('Signs of carer stress or burnout'),
  homeEnvironment: z
    .string()
    .nullable()
    .describe('Notable environmental observations'),
  capacityConcerns: z
    .string()
    .nullable()
    .describe('Mental capacity concerns if mentioned'),
})

export const Step1ExtractionSchema = z.object({
  urgencyLevel: z
    .enum(['emergency', 'urgent', 'soon', 'routine'])
    .describe('Overall urgency classification'),
  urgencyRationale: z
    .string()
    .describe('Brief explanation of why this urgency was assigned'),
  executiveSummary: z
    .string()
    .describe('1-2 sentence summary for top-of-screen display'),
  redFlags: z
    .array(z.string())
    .describe('Immediate or high-risk concerns for prominent UI surfacing'),
  keyConditions: z
    .array(z.string())
    .describe('Top 3-5 clinical conditions or findings in priority order'),
  patientDemographics: patientDemographicsSchema.describe(
    'Patient demographics extracted from transcript',
  ),
  visitMetadata: visitMetadataSchema.describe('Visit context and metadata'),
  soapNote: soapNoteSchema.describe('SOAP-format clinical note'),
  vitals: z
    .array(vitalSignSchema)
    .describe('Vital signs recorded during the appointment'),
  medications: z
    .array(medicationEntrySchema)
    .describe('Medications discussed, started, stopped, or changed'),
  socialContext: socialContextSchema.describe(
    'Social and safeguarding context',
  ),
  transcriptQualityNotes: z
    .string()
    .nullable()
    .describe(
      'Issues with transcript quality: inaudible sections, contradictions, unclear segments',
    ),
})

export type Step1Extraction = z.infer<typeof Step1ExtractionSchema>

const gpUpdateLetterSchema = z.object({
  recipientPractice: z
    .string()
    .describe('Target GP practice name or "GP Surgery" if unknown'),
  subject: z.enum([
    '[Urgent] Community Nursing Visit Update',
    '[Routine] Community Nursing Visit Update',
  ]),
  body: z
    .string()
    .describe(
      'Professional ready-to-send clinical letter using exact demographics from Step 1 if available',
    ),
  priority: z.enum(['urgent', 'routine']).describe('Letter priority'),
  quickActions: z
    .array(quickActionSchema)
    .describe('Actions to send, copy, or otherwise use the GP letter'),
})

const sbarHandoverSchema = z.object({
  situation: z.string().describe('SBAR situation'),
  background: z.string().describe('SBAR background'),
  assessment: z.string().describe('SBAR assessment'),
  recommendation: z.string().describe('SBAR recommendation'),
  quickActions: z
    .array(quickActionSchema)
    .describe('Actions to copy, send, or otherwise use the SBAR handover'),
})

const patientCommunicationSchema = z.object({
  recipient: z.enum(['patient', 'carer']).describe('Intended recipient'),
  format: z.enum(['sms', 'email']).describe('Draft communication format'),
  subject: z
    .string()
    .nullable()
    .describe('Email subject if format=email, otherwise null'),
  message: z
    .string()
    .describe('Patient-friendly draft message in clear, plain language'),
  quickActions: z
    .array(quickActionSchema)
    .describe('Actions to send or copy this communication'),
  supportingTranscriptEvidence: z
    .array(transcriptEvidenceSchema)
    .describe('Transcript evidence supporting this communication'),
})

const referralSchema = z.object({
  service: z.string().describe('Service or team to refer to'),
  targetProvider: z
    .string()
    .nullable()
    .describe('Specific provider name if known'),
  suggestedFormName: z
    .string()
    .nullable()
    .describe('Specific referral form or workflow name if evident'),
  urgency: z
    .enum(['emergency', 'urgent', 'routine', '2_week_wait'])
    .describe('Referral urgency'),
  reason: z.string().describe('Clinical reason for referral'),
  keyInformation: z
    .string()
    .describe('Key clinical information needed for referral'),
  suggestedTimeframe: z.string().describe('When the referral should be made'),
  prefilledFormData: formDataSchema.describe(
    'Key-value pairs suitable for mapping into digital forms',
  ),
  supportingTranscriptEvidence: z
    .array(transcriptEvidenceSchema)
    .describe('Transcript evidence supporting this referral'),
  ragCitations: z
    .array(ragCitationSchema)
    .describe('Policies or SOPs supporting this referral'),
  quickActions: z
    .array(quickActionSchema)
    .describe('Actions to call, email, submit, or copy referral content'),
})

const internalTaskSchema = z.object({
  category: z
    .enum([
      'follow_up',
      'communication',
      'equipment',
      'prescribing',
      'admin',
      'patient_education',
      'safeguarding',
    ])
    .describe('Task category'),
  label: z.string().describe('Short actionable text'),
  detail: z.string().describe('Specific detail: what, when, who'),
  priority: z
    .enum(['urgent', 'routine', 'informational'])
    .describe('Task priority'),
  timeframe: z.string().describe('When the task should happen'),
  owner: z.string().describe('Role responsible for the task'),
  supportingTranscriptEvidence: z
    .array(transcriptEvidenceSchema)
    .describe('Transcript evidence supporting this task'),
  ragCitations: z
    .array(ragCitationSchema)
    .describe('Policies or SOPs supporting this task'),
  quickActions: z
    .array(quickActionSchema)
    .describe('Actions to complete or progress the task'),
})

export const Step2ActionsSchema = z.object({
  referrals: z
    .array(referralSchema)
    .describe('Referrals required based on the case'),
  internalTasks: z
    .array(internalTaskSchema)
    .describe('Internal follow-up tasks and reminders'),
  gpUpdateLetter: gpUpdateLetterSchema.describe(
    'Draft GP update letter summarising the appointment',
  ),
  targetGpPractice: z
    .string()
    .nullable()
    .describe('GP practice name if explicitly mentioned'),
  sbarHandover: sbarHandoverSchema.describe('Standardised SBAR handover draft'),
  patientCommunication: z
    .array(patientCommunicationSchema)
    .describe('Draft messages to patient or carer'),
})

export type Step2Actions = z.infer<typeof Step2ActionsSchema>

const complianceAuditEntrySchema = z.object({
  sopRule: z
    .string()
    .describe('Concise plain-English summary of the policy requirement'),
  citation: ragCitationSchema.describe(
    'RAG citation supporting this audit rule',
  ),
  status: z.enum(['compliant', 'gap_identified', 'not_applicable']),
  determinationReason: z.enum([
    'verbalised_and_verifiable',
    'not_mentioned_but_relevant',
    'audio_limitation_visual_or_physical',
    'out_of_scope',
    'informational_only',
  ]),
  severity: z
    .enum(['high', 'medium', 'low', 'none'])
    .describe('Gap severity. Use none if compliant or not applicable'),
  evidence: z
    .string()
    .describe('Transcript evidence or explicit explanation of omission'),
  remediation: z
    .string()
    .nullable()
    .describe('Specific remediation for gaps only'),
  remediationQuickActions: z
    .array(quickActionSchema)
    .describe('Actions to help rectify identified gaps'),
})

export const Step3ComplianceSchema = z.object({
  auditEntries: z
    .array(complianceAuditEntrySchema)
    .describe('Compliance audit results against retrieved policies'),
})

export type Step3Compliance = z.infer<typeof Step3ComplianceSchema>

export interface AppointmentNoteResult {
  step1: Step1Extraction
  step2: Step2Actions
  step3?: Step3Compliance
}

export type MedicationEntry = z.infer<typeof medicationEntrySchema>
export type QuickAction = z.infer<typeof quickActionSchema>
export type RagCitation = z.infer<typeof ragCitationSchema>
export type TranscriptEvidence = z.infer<typeof transcriptEvidenceSchema>
