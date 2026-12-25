import { z } from "zod";

export const createIcuFlowsheetSchema = z
  .object({
    admissionId: z.string().trim().min(1).max(128),
    heartRateBpm: z.number().int().min(20).max(260).optional(),
    systolicMmHg: z.number().int().min(40).max(300).optional(),
    diastolicMmHg: z.number().int().min(20).max(200).optional(),
    spo2Pct: z.number().int().min(0).max(100).optional(),
    respRatePerMin: z.number().int().min(4).max(80).optional(),
    tempCelsiusTenths: z.number().int().min(280).max(450).optional(),
    gcsScore: z.number().int().min(3).max(15).optional(),
    urineOutputMl: z.number().int().min(0).max(10000).optional(),
    intakeMl: z.number().int().min(0).max(10000).optional(),
    ventilatorMode: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export const createImmunizationSchema = z
  .object({
    patientId: z.string().trim().min(1).max(128),
    vaccineName: z.string().trim().min(2).max(160),
    cvxCode: z.string().trim().max(32).optional(),
    doseNumber: z.number().int().min(1).max(20).default(1),
    lotNumber: z.string().trim().min(1).max(64),
    route: z.string().trim().min(1).max(40).default("IM"),
    site: z.string().trim().min(1).max(80).default("Left Deltoid"),
    nextDueDate: z.string().datetime().optional(),
    adverseReaction: z.string().trim().max(500).optional(),
  })
  .strict();

export const createSurveillanceCaseSchema = z
  .object({
    patientId: z.string().trim().min(1).max(128),
    syndromeCode: z.string().trim().min(2).max(40),
    diseaseLabel: z.string().trim().min(2).max(160),
    classification: z.enum(["PROVISIONAL", "PROBABLE", "CONFIRMED"]).default("PROVISIONAL"),
    onsetDate: z.string().datetime(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export const submitFieldDraftSchema = z
  .object({
    clientDraftId: z.string().trim().min(6).max(128).regex(/^[A-Za-z0-9_-]+$/),
    patientId: z.string().trim().min(1).max(128),
    kind: z.enum(["INTAKE_NOTE", "VITALS_DRAFT"]),
    baseVersion: z.number().int().min(1).max(10000).default(1),
    payloadJson: z.record(z.string(), z.unknown()),
  })
  .strict();

export const resolveFieldDraftSchema = z
  .object({
    action: z.enum(["MERGE", "DISCARD"]),
    resolutionNote: z.string().trim().min(5).max(500),
  })
  .strict();

export const createDpdpRequestSchema = z
  .object({
    patientId: z.string().trim().min(1).max(128),
    requestType: z.enum(["ACCESS", "CORRECTION", "ERASURE", "NOMINATION"]),
    summary: z.string().trim().min(5).max(1000),
    dueDays: z.number().int().min(1).max(90).default(30),
  })
  .strict();

export const transitionDpdpRequestSchema = z
  .object({
    status: z.enum(["IN_REVIEW", "COMPLETED", "REJECTED_RETENTION_LAW"]),
    retentionOverride: z.boolean().default(false),
    retentionReason: z.string().trim().max(500).optional(),
    resolutionSummary: z.string().trim().min(5).max(1000),
  })
  .strict();

export const createBreakGlassSchema = z
  .object({
    patientId: z.string().trim().min(1).max(128),
    scope: z.string().trim().min(3).max(80).default("MENTAL_HEALTH_EMERGENCY"),
    justification: z.string().trim().min(10).max(1000),
    ttlHours: z.number().int().min(1).max(24).default(4),
  })
  .strict();

export const decideBreakGlassSchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    decisionNote: z.string().trim().min(10).max(500),
  })
  .strict();

export const createOutboxEventSchema = z
  .object({
    adapter: z.enum(["ABDM_HIP", "HL7_LIS", "PHARMACY_ERP", "IDSP_SURVEILLANCE"]),
    eventType: z.string().trim().min(2).max(80),
    entityType: z.string().trim().min(2).max(80),
    entityId: z.string().trim().min(1).max(128),
    idempotencyKey: z.string().trim().min(6).max(128),
    payloadJson: z.record(z.string(), z.unknown()),
  })
  .strict();
