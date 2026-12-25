import { z } from "zod";
import { ALLOWED_SHARE_SCOPES } from "@/lib/slice17-coordination";

export const createRuralReferralSchema = z
  .object({
    patientId: z.string().min(4).max(64),
    idempotencyKey: z.string().trim().min(8).max(120),
    sourceClinicName: z.string().trim().min(2).max(160),
    chwName: z.string().trim().max(120).optional().nullable(),
    specialtyNeeded: z.string().trim().min(2).max(120),
    urgency: z.enum(["ROUTINE", "URGENT", "EMERGENCY_108_112"]).default("ROUTINE"),
    clinicalSummary: z.string().trim().min(5).max(1500),
    attachedDocumentId: z.string().min(4).max(64).optional().nullable(),
  })
  .strict();

export const transitionRuralReferralSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    status: z.enum(["SCHEDULED", "COMPLETED", "CANCELLED"]),
    resolutionNote: z.string().trim().min(5).max(500),
  })
  .strict();

export const createClinicalIncidentSchema = z
  .object({
    patientId: z.string().min(4).max(64).optional().nullable(),
    category: z.enum([
      "MEDICATION_NEAR_MISS",
      "ALLERGY_MISS",
      "FALL",
      "HANDOFF_GAP",
      "LAB_DELAY",
      "EQUIPMENT",
      "PRIVACY",
      "OTHER",
    ]),
    severity: z.enum(["NEAR_MISS", "LOW", "MODERATE", "SEVERE"]),
    summary: z.string().trim().min(5).max(1500),
    immediateAction: z.string().trim().min(5).max(1000),
  })
  .strict();

export const createRecordShareGrantSchema = z
  .object({
    patientId: z.string().min(4).max(64),
    recipientLabel: z.string().trim().min(2).max(160),
    recipientKind: z.enum(["CAREGIVER", "EXTERNAL_DOCTOR", "REFERRING_CLINIC"]),
    allowedScopes: z.array(z.enum(ALLOWED_SHARE_SCOPES)).min(1).max(8),
    mentalHealthExcluded: z.literal(true),
    expiresInHours: z.number().int().min(1).max(2160).default(168),
  })
  .strict();

export const revokeRecordShareSchema = z
  .object({
    reason: z.string().trim().min(5).max(500),
  })
  .strict();

export const createBloodDonorSchema = z
  .object({
    displayAlias: z.string().trim().min(2).max(80),
    bloodGroup: z.enum(["A_POS", "A_NEG", "B_POS", "B_NEG", "AB_POS", "AB_NEG", "O_POS", "O_NEG"]),
    phone: z.string().trim().min(10).max(20),
    consentObtained: z.literal(true),
    eligibleAfterDate: z.string().datetime(),
  })
  .strict();

export const createOrganReferralSchema = z
  .object({
    patientId: z.string().min(4).max(64).optional().nullable(),
    idempotencyKey: z.string().trim().min(8).max(120),
    authorizedBody: z.enum(["NOTTO", "ROTTO", "SOTTO"]),
    organCategory: z.string().trim().min(2).max(80),
    externalRefCode: z.string().trim().min(4).max(100),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();
