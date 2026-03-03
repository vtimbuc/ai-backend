import { z } from 'zod'

export const completionNoteSchema = z
  .object({
    presentingComplaint: z
      .string()
      .nullable()
      .describe('Main reason for contact in UK clinical wording'),
    historyOfPresentIllness: z
      .string()
      .nullable()
      .describe(
        'History of current symptoms including onset, duration and context',
      ),
    examinationFindings: z
      .string()
      .nullable()
      .describe('Relevant examination and objective findings'),
    assessment: z
      .string()
      .nullable()
      .describe('Clinical findings and diagnosis'),
    differentialDiagnosis: z
      .string()
      .nullable()
      .describe('Differentials considered, if explicitly discussed'),
    managementPlan: z
      .string()
      .nullable()
      .describe(
        'Management plan including treatment, investigations and referrals',
      ),
    medications: z
      .array(
        z
          .object({
            name: z.string().nullable().describe('Medication name'),
            dose: z.string().nullable().describe('Dose and units'),
            route: z.string().nullable().describe('Route of administration'),
            frequency: z.string().nullable().describe('Frequency'),
            duration: z.string().nullable().describe('Duration'),
          })
          .strict(),
      )
      .nullable()
      .describe('Medication changes or prescriptions explicitly mentioned'),
    followUp: z
      .string()
      .nullable()
      .describe('Planned follow-up, timeframe and setting'),
    safetyNettingAdvice: z
      .string()
      .nullable()
      .describe('Advice on warning symptoms and when to seek further help'),
    safeguardingConcerns: z
      .string()
      .nullable()
      .describe('Safeguarding concerns if explicitly mentioned'),
    additionalNotes: z
      .string()
      .nullable()
      .describe(
        'Other relevant details including uncertainty from transcript quality',
      ),
  })
  .strict()

export type CompletionNote = z.infer<typeof completionNoteSchema>
