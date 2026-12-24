import { z } from "zod";

export const createTariffItemSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(40)
      .regex(/^[A-Za-z0-9_-]+$/),
    category: z.enum(["CONSULTATION", "ROOM_BED", "PROCEDURE", "LABORATORY", "PHARMACY", "OTHER"]),
    description: z.string().trim().min(2).max(160),
    hsnSacCode: z.string().trim().max(20).optional(),
    unitPricePaise: z.number().int().min(0).max(100_000_000),
    gstRateBps: z.number().int().min(0).max(2800).default(500),
  })
  .strict();

export const createInsuranceClaimSchema = z
  .object({
    billId: z.string().trim().min(1).max(128),
    tpaName: z.string().trim().min(2).max(160),
    schemeName: z.string().trim().max(120).optional(),
    policyNumber: z.string().trim().min(2).max(80),
    requestedPaise: z.number().int().min(0).max(1_000_000_000),
    remarks: z.string().trim().max(500).optional(),
  })
  .strict();

export const transitionInsuranceClaimSchema = z
  .object({
    status: z.enum(["SUBMITTED", "QUERY_RAISED", "APPROVED", "REJECTED", "SETTLED"]),
    approvedPaise: z.number().int().min(0).max(1_000_000_000).optional(),
    settledPaise: z.number().int().min(0).max(1_000_000_000).optional(),
    remarks: z.string().trim().max(500).optional(),
  })
  .strict();

export const openCashShiftSchema = z
  .object({
    openingFloatPaise: z.number().int().min(0).max(100_000_000).default(0),
  })
  .strict();

export const closeCashShiftSchema = z
  .object({
    countedCashPaise: z.number().int().min(0).max(1_000_000_000),
    varianceNote: z.string().trim().max(500).optional(),
  })
  .strict();
