import { z } from "zod";

export const createEmergencyTransferSchema = z
  .object({
    patientId: z.string().min(4).max(64),
    receivingFacilityId: z.string().min(4).max(64).optional().nullable(),
    ambulanceDispatchId: z.string().min(4).max(64).optional().nullable(),
    idempotencyKey: z.string().trim().min(8).max(120),
    destinationLabel: z.string().trim().min(3).max(200),
    emsReferenceCode: z.string().trim().max(80).optional().nullable(),
    etaMinutes: z.number().int().min(0).max(1440).optional().nullable(),
    bedReady: z.boolean().default(false),
    specialistReady: z.boolean().default(false),
    stabilizationChecklist: z
      .array(
        z.object({
          item: z.string().trim().min(2).max(140),
          done: z.boolean(),
        })
      )
      .max(20)
      .default([]),
    clinicalHandoffSummary: z.string().trim().min(5).max(1500),
  })
  .strict();

export const transitionEmergencyTransferSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    status: z.enum(["IN_TRANSIT", "RECEIVED_ACKNOWLEDGED", "ARRIVED", "CANCELLED"]),
    bedReady: z.boolean().optional(),
    specialistReady: z.boolean().optional(),
    etaMinutes: z.number().int().min(0).max(1440).optional().nullable(),
    acknowledgementNote: z.string().trim().min(5).max(500).optional().nullable(),
  })
  .strict();
