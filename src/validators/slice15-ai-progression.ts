import { z } from "zod";

export const aiSoapDraftSchema = z
  .object({
    patientId: z.string().min(4).max(64).optional(),
    rawNoteText: z.string().min(5).max(8000),
    sourceCategory: z.string().max(64).optional(),
    persistDraft: z.boolean().optional().default(true),
  })
  .strict();

export const aiCodeAssistSchema = z
  .object({
    query: z.string().min(2).max(500),
    system: z.enum(["ICD_10", "ICD_11", "LOINC", "INN"]).optional(),
    limit: z.number().int().min(1).max(10).optional().default(5),
    persistDraft: z.boolean().optional().default(false),
  })
  .strict();

export const aiHandoutSchema = z
  .object({
    patientId: z.string().min(4).max(64).optional(),
    language: z.enum(["EN", "HI", "MR", "BN", "TA"]),
    careInstructions: z.string().min(5).max(4000),
    followUpDays: z.number().int().min(1).max(365).optional().nullable(),
    redFlagSymptoms: z.string().max(1000).optional().nullable(),
    persistDraft: z.boolean().optional().default(true),
  })
  .strict();

export const aiEarlyWarningSchema = z
  .object({
    respRatePerMin: z.number().int().min(4).max(80).nullable().optional(),
    spo2Pct: z.number().int().min(40).max(100).nullable().optional(),
    onSupplementalOxygen: z.boolean().optional().default(false),
    systolicMmHg: z.number().int().min(40).max(300).nullable().optional(),
    heartRateBpm: z.number().int().min(20).max(250).nullable().optional(),
    tempCelsiusTenths: z.number().int().min(280).max(440).nullable().optional(),
    gcsScore: z.number().int().min(3).max(15).nullable().optional(),
  })
  .strict();

export const aiSafetyBriefSchema = z
  .object({
    patientId: z.string().min(4).max(64),
    persistDraft: z.boolean().optional().default(true),
  })
  .strict();

export const aiOpsQuerySchema = z
  .object({
    query: z.string().min(2).max(300),
  })
  .strict();

export const aiDraftReviewDecisionSchema = z
  .object({
    decision: z.enum(["ACCEPTED_EDITED", "REJECTED"]),
    clinicianNote: z.string().trim().min(5).max(1000),
  })
  .strict();

export const createFollowUpSchema = z
  .object({
    patientId: z.string().min(4).max(64),
    category: z.enum(["OPD_REVIEW", "VACCINE_DUE", "CHRONIC_CARE", "LAB_REPEAT", "POST_DISCHARGE"]),
    title: z.string().trim().min(3).max(200),
    dueDate: z.string().datetime(),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();

export const transitionFollowUpSchema = z
  .object({
    status: z.enum(["REMINDED_DEMO_NOOP", "BOOKED", "COMPLETED", "CANCELLED"]),
    channel: z.enum(["SMS_DEMO", "WHATSAPP_DEMO", "PHONE_DESK"]).optional(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export const createAbdmConsentSchema = z
  .object({
    patientId: z.string().min(4).max(64),
    artefactRef: z.string().trim().min(4).max(80),
    purposeCode: z.enum(["CAREMGT", "BTG", "PUBHLTH", "HPAYMT", "DSRCH"]),
    hiTypes: z
      .array(
        z.enum([
          "OPConsultation",
          "Prescription",
          "DiagnosticReport",
          "DischargeSummary",
          "ImmunizationRecord",
          "HealthDocumentRecord",
        ])
      )
      .min(1)
      .max(6),
    mentalHealthExcluded: z.literal(true),
    validFrom: z.string().datetime(),
    validUntil: z.string().datetime(),
  })
  .strict();

export const revokeAbdmConsentSchema = z
  .object({
    reason: z.string().trim().min(5).max(500),
  })
  .strict();
