import { z } from "zod";

const idSchema = z.string().trim().min(1).max(128);

export const createLabTestSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(40)
      .regex(/^[A-Za-z0-9_-]+$/),
    loincCode: z.string().trim().max(40).optional(),
    name: z.string().trim().min(2).max(160),
    sampleType: z.string().trim().min(2).max(80),
    referenceRangeText: z.string().trim().max(160).optional(),
    unit: z.string().trim().max(40).optional(),
    numericLow: z.number().finite().optional(),
    numericHigh: z.number().finite().optional(),
    criticalLow: z.number().finite().optional(),
    criticalHigh: z.number().finite().optional(),
    pricePaise: z.number().int().min(0).max(100_000_000),
    tatTargetMinutes: z.number().int().min(15).max(10_080).default(240),
  })
  .strict();

export const createLabOrderSchema = z
  .object({
    patientId: idSchema,
    testId: idSchema,
    priority: z.enum(["ROUTINE", "URGENT", "STAT"]).default("ROUTINE"),
    clinicalNotes: z.string().trim().max(500).optional(),
  })
  .strict();

export const updateLabOrderStatusSchema = z
  .object({
    status: z.enum(["COLLECTED", "IN_PROCESS", "VERIFIED", "CANCELLED"]),
  })
  .strict();

export const recordLabResultSchema = z
  .object({
    numericValue: z.number().finite().optional(),
    textValue: z.string().trim().min(1).max(500),
    unit: z.string().trim().max(40).optional(),
    interpretation: z.enum(["NORMAL", "ABNORMAL", "CRITICAL"]).optional(),
    amendmentReason: z.string().trim().max(500).optional(),
  })
  .strict();

export const ackCriticalLabSchema = z
  .object({
    criticalAckNote: z.string().trim().min(5).max(500),
  })
  .strict();
