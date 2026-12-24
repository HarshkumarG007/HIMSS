import { z } from "zod";

const entityIdSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/, "Invalid identifier");

export const credentialTypeSchema = z.enum([
  "MBBS_MD_SMC",
  "REGISTERED_DIETITIAN_IDA",
  "BNYS_AYUSH",
  "YOGA_THERAPIST_CERT",
  "BPT_MPT_PHYSIO",
  "PSYCHIATRIST_MD",
  "CLINICAL_PSYCHOLOGIST_RCI",
  "COUNSELLOR_UNREGULATED",
  "PREVENTIVE_MEDICINE_MD",
]);

export const credentialStatusSchema = z.enum([
  "PENDING",
  "VERIFIED",
  "EXPIRED",
  "REJECTED",
  "SUSPENDED",
  "REVALIDATION_REQUIRED",
]);

export const careServiceCategorySchema = z.enum([
  "MEDICAL_ALLOPATHIC",
  "NUTRITION_DIETETICS",
  "PHYSIOTHERAPY_REHAB",
  "YOGA_NATUROPATHY",
  "MENTAL_WELLNESS",
  "PREVENTIVE_HEALTH",
  "LIFESTYLE_MANAGEMENT",
]);

export const referralModeSchema = z.enum([
  "AVAILABLE",
  "RECOMMENDED",
  "REQUIRED_REVIEW",
]);

export const requiredReviewKindSchema = z.enum([
  "REQUIRED_ASSESSMENT",
  "REQUIRED_ACKNOWLEDGEMENT",
  "REQUIRED_TREATMENT",
]);

export const referralResolutionStatusSchema = z.enum([
  "COMPLETED",
  "DECLINED",
  "EXEMPTED",
  "SERVICE_UNAVAILABLE",
]);

export const createCareServiceSchema = z
  .object({
    category: careServiceCategorySchema,
    code: z
      .string()
      .trim()
      .min(2)
      .max(40)
      .regex(/^[A-Z0-9_-]+$/, "Code must be uppercase alphanumeric with _ or -"),
    nameEn: z.string().trim().min(2).max(120),
    nameHi: z.string().trim().min(2).max(120),
    defaultMode: referralModeSchema.default("AVAILABLE"),
    defaultReviewKind: requiredReviewKindSchema.nullable().optional(),
    feePaise: z.number().int().min(0).max(50_000_000).default(0),
    requiresPhysicianReview: z.boolean().default(false),
    clinicalLeadName: z.string().trim().max(120).nullable().optional(),
    sopReference: z.string().trim().max(120).nullable().optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.defaultMode === "REQUIRED_REVIEW"
        ? v.defaultReviewKind != null
        : v.defaultReviewKind == null,
    {
      message: "defaultReviewKind must be set if and only if defaultMode is REQUIRED_REVIEW",
      path: ["defaultReviewKind"],
    }
  );

export const createCredentialSchema = z
  .object({
    doctorId: entityIdSchema,
    credentialType: credentialTypeSchema,
    issuingBody: z.string().trim().min(2).max(160),
    registrationNumber: z.string().trim().min(3).max(80),
    jurisdiction: z.string().trim().min(2).max(80),
    issuedAt: z.string().datetime(),
    expiresAt: z.string().datetime().nullable().optional(),
    evidenceReference: z.string().trim().max(240).nullable().optional(),
  })
  .strict();

export const updateCredentialStatusSchema = z
  .object({
    verificationStatus: credentialStatusSchema,
    statusReason: z.string().trim().min(3).max(400),
    evidenceReference: z.string().trim().max(240).nullable().optional(),
    expiresAt: z.string().datetime().nullable().optional(),
  })
  .strict();

export const createCareReferralSchema = z
  .object({
    patientId: entityIdSchema,
    appointmentId: entityIdSchema.nullable().optional(),
    careServiceId: entityIdSchema,
    targetDoctorId: entityIdSchema.nullable().optional(),
    initiatedBy: z.enum(["PATIENT", "DOCTOR", "FACILITY_POLICY"]).default("DOCTOR"),
    mode: referralModeSchema.optional(),
    requiredReviewKind: requiredReviewKindSchema.nullable().optional(),
    clinicalReason: z.string().trim().min(5).max(500),
    emergencyOverride: z.boolean().default(false),
    prepaidPaymentId: entityIdSchema.nullable().optional(),
  })
  .strict();

export const resolveCareReferralSchema = z
  .object({
    status: referralResolutionStatusSchema,
    exitReason: z.string().trim().min(5).max(500),
    emergencyOverride: z.boolean().optional(),
  })
  .strict();

export const createCareConsentSchema = z
  .object({
    patientId: entityIdSchema,
    careServiceId: entityIdSchema,
    version: z.string().trim().min(2).max(20).default("v1.0"),
    language: z.enum(["EN", "HI"]).default("EN"),
    consentGiven: z.boolean(),
    consentText: z.string().trim().min(20).max(4000),
    revokedReason: z.string().trim().min(5).max(400).optional(),
  })
  .strict();

// Phase 19 — Nutrition & Dietetics
export const createDietaryAssessmentSchema = z
  .object({
    patientId: entityIdSchema,
    dietaryPattern: z.string().trim().min(2).max(80),
    foodAllergens: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
    restrictions: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
    notes: z.string().trim().min(3).max(2000),
  })
  .strict();

export const carePlanItemInputSchema = z
  .object({
    itemType: z.string().trim().min(2).max(40),
    label: z.string().trim().min(2).max(160),
    guidance: z.string().trim().min(3).max(1000),
    frequency: z.string().trim().max(80).nullable().optional(),
    duration: z.string().trim().max(80).nullable().optional(),
  })
  .strict();

export const createCarePlanSchema = z
  .object({
    patientId: entityIdSchema,
    serviceCategory: careServiceCategorySchema,
    supersedesPlanId: entityIdSchema.nullable().optional(),
    title: z.string().trim().min(3).max(160),
    summary: z.string().trim().min(5).max(2000),
    items: z.array(carePlanItemInputSchema).min(1).max(30),
    foodConflictAck: z
      .object({
        acknowledged: z.literal(true),
        reason: z.string().trim().min(8).max(500),
        digest: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .strict()
      .optional(),
    physicianReviewAcknowledged: z.boolean().optional(),
  })
  .strict();

// Phase 20 — Yoga, Naturopathy, Physiotherapy & Group Sessions
export const createPhysioYogaAssessmentSchema = z
  .object({
    patientId: entityIdSchema,
    serviceCategory: z.enum(["PHYSIOTHERAPY_REHAB", "YOGA_NATUROPATHY", "LIFESTYLE_MANAGEMENT"]),
    conditionFlags: z.array(z.string().trim().min(2).max(80)).max(30).default([]),
    proposedInterventions: z.array(z.string().trim().min(2).max(120)).min(1).max(30),
    functionalNotes: z.string().trim().min(3).max(2000),
    contraindicationAck: z
      .object({
        acknowledged: z.literal(true),
        reason: z.string().trim().min(8).max(500),
        digest: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .strict()
      .optional(),
  })
  .strict();

export const createGroupSessionSchema = z
  .object({
    serviceCategory: careServiceCategorySchema,
    doctorId: entityIdSchema,
    title: z.string().trim().min(3).max(160),
    scheduledAt: z.string().datetime(),
    maxAttendees: z.number().int().min(1).max(100).default(12),
    patientIds: z.array(entityIdSchema).max(100).default([]),
  })
  .strict();

export const groupCheckInSchema = z
  .object({
    accessCode: z.string().trim().min(16).max(128),
  })
  .strict();

// Phase 21 — Confidential Mental Health
export const createMentalHealthGrantSchema = z
  .object({
    patientId: entityIdSchema,
    granteeUserId: entityIdSchema,
    justification: z.string().trim().min(10).max(500),
    durationHours: z.number().int().min(1).max(72).default(24),
  })
  .strict();

export const revokeMentalHealthGrantSchema = z
  .object({
    grantId: entityIdSchema,
  })
  .strict();

export const createMentalHealthNoteSchema = z
  .object({
    patientId: entityIdSchema,
    supersedesNoteId: entityIdSchema.nullable().optional(),
    noteBody: z.string().trim().min(5).max(10000),
    crisisFlag: z.boolean().default(false),
    escalationOutcome: z.string().trim().min(5).max(1000).optional(),
    escalatedToUserId: entityIdSchema.optional(),
  })
  .strict();

export const createWellnessAssessmentSchema = z
  .object({
    patientId: entityIdSchema,
    instrumentCode: z
      .string()
      .trim()
      .min(2)
      .max(40)
      .regex(/^[A-Z0-9_-]+$/, "Instrument code must be uppercase identifier"),
    instrumentVersion: z.string().trim().min(1).max(20),
    language: z.enum(["EN", "HI"]).default("EN"),
    totalScore: z.number().int().min(0).max(200),
    screeningBand: z.enum(["MINIMAL", "MILD", "MODERATE", "MODERATELY_SEVERE", "SEVERE"]),
  })
  .strict();

// Phase 22 — Care Plan Reviews
export const createCarePlanReviewSchema = z
  .object({
    carePlanId: entityIdSchema,
    decision: z.enum(["APPROVED", "CHANGES_REQUESTED", "FLAGGED"]),
    reviewNotes: z.string().trim().min(5).max(2000),
  })
  .strict();

// Phase 23 — ABDM Consent Artefact Structural Validator (local-only, zero outbound call)
export const abdmConsentArtefactSchema = z
  .object({
    consentId: z.string().trim().min(8).max(80),
    patientAbhaAddress: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9._-]{3,64}@(?:abdm|sbx)$/, "Valid ABHA address required"),
    purposeCode: z.enum(["CAREMGT", "BTG", "PUBHLTH", "HPAYMT", "DSRCH"]),
    hiTypes: z
      .array(
        z.enum([
          "Prescription",
          "DiagnosticReport",
          "OPConsultation",
          "DischargeSummary",
          "ImmunizationRecord",
          "HealthDocumentRecord",
          "WellnessRecord",
        ])
      )
      .min(1),
    dateRangeFrom: z.string().datetime(),
    dateRangeTo: z.string().datetime(),
    expiryAt: z.string().datetime(),
    excludeMentalHealth: z.literal(true).default(true),
  })
  .strict();
