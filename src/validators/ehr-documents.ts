import { z } from "zod";

const entityIdSchema = z.string().trim().regex(/^[a-zA-Z0-9_-]{3,64}$/, "Invalid identifier");

export const createConditionSchema = z
  .object({
    codeSystem: z.enum(["ICD_11", "SNOMED_CT", "ICD_10", "FREE_TEXT"]).default("FREE_TEXT"),
    code: z.string().trim().min(1).max(40).optional().nullable(),
    displayName: z.string().trim().min(2).max(200),
    status: z.enum(["ACTIVE", "RESOLVED", "INACTIVE", "ENTERED_IN_ERROR"]).default("ACTIVE"),
    severity: z.enum(["MILD", "MODERATE", "SEVERE", "LIFE_THREATENING"]).optional().nullable(),
    onsetDate: z.string().datetime().optional().nullable(),
    resolvedDate: z.string().datetime().optional().nullable(),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.codeSystem !== "FREE_TEXT" && (!v.code || !v.code.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["code"],
        message: "Code is required when codeSystem is ICD_11, SNOMED_CT, or ICD_10",
      });
    }
    if (v.onsetDate && v.resolvedDate && new Date(v.resolvedDate) < new Date(v.onsetDate)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["resolvedDate"],
        message: "resolvedDate cannot be earlier than onsetDate",
      });
    }
  });

export const updateConditionSchema = z
  .object({
    status: z.enum(["ACTIVE", "RESOLVED", "INACTIVE", "ENTERED_IN_ERROR"]),
    resolvedDate: z.string().datetime().optional().nullable(),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();

export const createActiveMedicationSchema = z
  .object({
    medicationName: z.string().trim().min(2).max(200),
    dosage: z.string().trim().min(1).max(80),
    frequency: z.string().trim().min(1).max(80),
    route: z.string().trim().min(1).max(40).optional().nullable(),
    source: z.enum(["PRESCRIBED", "PATIENT_REPORTED", "EXTERNAL_HOSPITAL"]).default("PRESCRIBED"),
    startedAt: z.string().datetime().optional(),
    sourcePrescriptionId: entityIdSchema.optional().nullable(),
  })
  .strict();

export const updateActiveMedicationSchema = z
  .object({
    status: z.enum(["ACTIVE", "COMPLETED", "STOPPED", "ENTERED_IN_ERROR"]),
    endedAt: z.string().datetime().optional().nullable(),
    stopReason: z.string().trim().max(400).optional().nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.status === "STOPPED" && (!v.stopReason || v.stopReason.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["stopReason"],
        message: "Stopping a medication requires a stopReason of at least 5 characters",
      });
    }
  });

export const registerPatientDocumentSchema = z
  .object({
    category: z.enum([
      "LAB_REPORT",
      "IMAGING",
      "SIGNED_PRESCRIPTION",
      "DISCHARGE_SUMMARY",
      "CONSENT_SCAN",
      "EXTERNAL_RECORD",
      "OTHER",
    ]),
    title: z.string().trim().min(2).max(200),
    fileName: z.string().trim().min(1).max(160),
    mimeType: z.enum(["application/pdf", "image/png", "image/jpeg"]),
    sizeBytes: z.number().int().min(1).max(10 * 1024 * 1024).optional(),
    sha256Hex: z.string().trim().regex(/^[0-9a-f]{64}$/, "sha256Hex must be 64 lowercase hex chars").optional(),
    contentBase64: z.string().trim().max(15 * 1024 * 1024).optional(),
    supersedesDocumentId: entityIdSchema.optional().nullable(),
    expiresAt: z.string().datetime().optional().nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.contentBase64 && (!v.sha256Hex || !v.sizeBytes)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sha256Hex"],
        message: "Provide either contentBase64 or both sizeBytes and sha256Hex (for metadata-only registration)",
      });
    }
  });
