import { z } from "zod";

export const createClinicalAlertSchema = z
  .object({
    patientId: z.string().min(4).max(64),
    sourceKind: z.enum(["ALLERGY", "VITAL_DETERIORATION", "CRITICAL_LAB", "MED_REC", "PRO_RED_FLAG", "MANUAL_CLINICAL"]),
    sourceEntityId: z.string().max(64).optional().nullable(),
    severity: z.enum(["WARNING", "CRITICAL"]),
    code: z.string().trim().min(2).max(64),
    message: z.string().trim().min(5).max(1000),
    ownerUserId: z.string().min(4).max(64).optional().nullable(),
    slaMinutes: z.number().int().min(5).max(1440).optional(),
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
  })
  .strict();

export const acknowledgeClinicalAlertSchema = z
  .object({
    action: z.enum(["ACKNOWLEDGED", "DISMISSED"]),
    expectedVersion: z.number().int().min(1),
    acknowledgementNote: z.string().trim().min(5).max(1000),
  })
  .strict();

export const escalateClinicalAlertSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    ownerUserId: z.string().min(4).max(64).optional().nullable(),
    escalationNote: z.string().trim().min(5).max(500),
  })
  .strict();

export const createMedRecSchema = z
  .object({
    stage: z.enum(["OPD_REVIEW", "ADMISSION", "TRANSFER", "DISCHARGE"]),
    supersedesMedRecId: z.string().min(4).max(64).optional().nullable(),
    homeMeds: z
      .array(
        z.object({
          name: z.string().trim().min(2).max(120),
          dose: z.string().trim().max(80).optional().default(""),
          status: z.enum(["CONTINUE", "HOLD", "STOP", "VERIFY"]).default("VERIFY"),
        })
      )
      .max(50),
    discrepancyNotes: z.string().trim().max(1500).optional().nullable(),
    signNow: z.boolean().optional().default(false),
  })
  .strict();

export const createProOutcomeSchema = z
  .object({
    patientId: z.string().min(4).max(64),
    painScore: z.number().int().min(0).max(10),
    feverReported: z.boolean().default(false),
    breathingDifficulty: z.boolean().default(false),
    woundConcern: z.boolean().default(false),
    medAdherence: z.enum(["AS_PRESCRIBED", "MISSED_DOSES", "STOPPED"]).default("AS_PRESCRIBED"),
    ownerUserId: z.string().min(4).max(64).optional().nullable(),
    freeTextNote: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();
