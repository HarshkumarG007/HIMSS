import { z } from "zod";

export const createCostEstimateSchema = z
  .object({
    patientId: z.string().min(4).max(64),
    title: z.string().trim().min(3).max(200),
    tariffAssumptionVersion: z.string().trim().min(2).max(40),
    tariffSourceNote: z.string().trim().min(5).max(300),
    lineItems: z
      .array(
        z.object({
          label: z.string().trim().min(2).max(160),
          quantity: z.number().int().min(1).max(1000),
          unitPricePaise: z.number().int().min(0).max(100_000_000),
          gstRateBps: z.number().int().min(0).max(2800),
        })
      )
      .min(1)
      .max(50),
  })
  .strict();

export const schemeScreenSchema = z
  .object({
    hasRationOrBplCard: z.boolean().default(false),
    estimatedAnnualIncomePaise: z.number().int().min(0).max(2_000_000_000).nullable().optional(),
    requiresInpatientCare: z.boolean().default(false),
    stateName: z.string().trim().max(80).nullable().optional(),
  })
  .strict();

export const createAssistanceSchema = z
  .object({
    patientId: z.string().min(4).max(64),
    schemeName: z.string().trim().min(2).max(120),
    estimatedPaise: z.number().int().min(0).max(100_000_000).default(0),
    requestedPaise: z.number().int().min(1).max(100_000_000),
    screeningSource: z.string().trim().min(5).max(300),
    reviewNotes: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();

export const transitionAssistanceSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    status: z.enum([
      "SUBMITTED",
      "UNDER_SOCIAL_REVIEW",
      "EXTERNAL_VERIFICATION_PENDING",
      "APPROVED",
      "PARTIALLY_DISBURSED",
      "DISBURSED",
      "REJECTED",
    ]),
    schemeVerificationStatus: z
      .enum([
        "EXTERNAL_VERIFICATION_REQUIRED",
        "OFFICIAL_VERIFIED_EXTERNAL",
        "OFFICIAL_REJECTED_EXTERNAL",
        "NOT_APPLICABLE",
      ])
      .optional(),
    schemeVerifiedByExternalRef: z.string().trim().min(5).max(120).optional().nullable(),
    approvedPaise: z.number().int().min(0).max(100_000_000).optional(),
    disbursedPaise: z.number().int().min(0).max(100_000_000).optional(),
    reviewNotes: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();
