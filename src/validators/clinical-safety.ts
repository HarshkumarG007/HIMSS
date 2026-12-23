import { z } from "zod";

export const createAllergySchema = z
  .object({
    substance: z.string().trim().min(2).max(120),
    reaction: z.string().trim().min(2).max(240),
    severity: z.enum(["MILD", "MODERATE", "SEVERE", "LIFE_THREATENING"]),
  })
  .strict();

export const updateAllergyStatusSchema = z
  .object({
    status: z.enum(["ACTIVE", "RESOLVED", "ENTERED_IN_ERROR"]),
    resolvedReason: z.string().trim().min(5).max(300).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.status !== "ACTIVE" && (!v.resolvedReason || v.resolvedReason.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["resolvedReason"],
        message: "Resolving or marking entered-in-error requires a reason (>= 5 characters)",
      });
    }
  });

export const createVitalsSchema = z
  .object({
    appointmentId: z.string().trim().min(1).max(64).optional().nullable(),
    systolicMmHg: z.coerce.number().int().min(40).max(300).optional().nullable(),
    diastolicMmHg: z.coerce.number().int().min(20).max(200).optional().nullable(),
    heartRateBpm: z.coerce.number().int().min(20).max(280).optional().nullable(),
    tempCelsiusTenths: z.coerce.number().int().min(280).max(440).optional().nullable(),
    spo2Pct: z.coerce.number().int().min(40).max(100).optional().nullable(),
    respRatePerMin: z.coerce.number().int().min(4).max(80).optional().nullable(),
    weightGrams: z.coerce.number().int().min(200).max(500000).optional().nullable(),
    heightCmTenths: z.coerce.number().int().min(300).max(2800).optional().nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const anyPresent = [
      v.systolicMmHg,
      v.diastolicMmHg,
      v.heartRateBpm,
      v.tempCelsiusTenths,
      v.spo2Pct,
      v.respRatePerMin,
      v.weightGrams,
      v.heightCmTenths,
    ].some((x) => x !== null && x !== undefined);
    if (!anyPresent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "At least one vital-sign measurement is required",
      });
    }
    if (
      v.systolicMmHg != null &&
      v.diastolicMmHg != null &&
      v.systolicMmHg <= v.diastolicMmHg
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["systolicMmHg"],
        message: "Systolic BP must be greater than diastolic BP",
      });
    }
  });

export const createConsultationAmendmentSchema = z
  .object({
    amendmentText: z.string().trim().min(5).max(3000),
    reason: z.string().trim().min(5).max(400),
    addendumDiagnosis: z.string().trim().min(2).max(1000).optional().nullable(),
  })
  .strict();

export const mergePatientsSchema = z
  .object({
    sourcePatientId: z.string().trim().min(1).max(64),
    targetPatientId: z.string().trim().min(1).max(64),
    reason: z.string().trim().min(5).max(400),
  })
  .strict();

export const unmergePatientSchema = z
  .object({
    sourcePatientId: z.string().trim().min(1).max(64),
    reason: z.string().trim().min(5).max(400),
    reviewConfirmed: z.boolean().default(false),
    reviewNotes: z.string().trim().min(10).max(600).optional(),
  })
  .strict();

export const createWaitlistEntrySchema = z
  .object({
    departmentId: z.string().trim().min(1).max(64),
    doctorId: z.string().trim().min(1).max(64).optional().nullable(),
    patientId: z.string().trim().min(1).max(64),
    visitType: z.enum(["NEW", "FOLLOW_UP"]).default("NEW"),
    preferredDateLocal: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

export const offerWaitlistSchema = z
  .object({
    slotId: z.string().trim().min(1).max(64),
    ttlMinutes: z.coerce.number().int().min(5).max(240).default(30),
  })
  .strict();

export const acceptWaitlistSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
    offerCode: z.string().trim().min(16).max(128).optional(),
  })
  .strict();
