import { z } from "zod";

const idSchema = z.string().trim().min(1).max(128);

export const drugScheduleSchema = z.enum(["NONE", "H", "H1", "X"]);
export const purchaseOrderStatusSchema = z.enum(["DRAFT", "ORDERED", "RECEIVED", "CANCELLED"]);

export const createMedicationCatalogSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(40)
      .regex(/^[A-Za-z0-9_-]+$/, "Code may contain letters, digits, _ or -"),
    genericName: z.string().trim().min(2).max(160),
    brandName: z.string().trim().max(160).optional(),
    dosageForm: z.string().trim().min(2).max(80),
    strength: z.string().trim().min(1).max(60),
    drugSchedule: drugScheduleSchema.default("NONE"),
    gstRateBps: z.number().int().min(0).max(2800).default(500),
    mrpPaise: z.number().int().min(0).max(100_000_000),
    reorderLevel: z.number().int().min(0).max(100_000).default(10),
  })
  .strict();

export const createPharmacyBatchSchema = z
  .object({
    medicationId: idSchema,
    batchNumber: z.string().trim().min(1).max(64),
    expiryDate: z.string().trim().refine((v) => !Number.isNaN(Date.parse(v)), "Invalid expiryDate"),
    quantityOnHand: z.number().int().min(0).max(1_000_000).default(0),
    unitCostPaise: z.number().int().min(0).max(100_000_000),
    mrpPaise: z.number().int().min(0).max(100_000_000),
    supplierName: z.string().trim().max(160).optional(),
  })
  .strict();

export const recallBatchSchema = z
  .object({
    recallReason: z.string().trim().min(5).max(500),
  })
  .strict();

export const createPurchaseOrderSchema = z
  .object({
    supplierName: z.string().trim().min(2).max(160),
    totalEstimatedPaise: z.number().int().min(0).max(1_000_000_000),
    notes: z.string().trim().max(500).optional(),
    status: z.enum(["DRAFT", "ORDERED"]).default("ORDERED"),
  })
  .strict();

export const receiveGoodsSchema = z
  .object({
    medicationId: idSchema,
    batchNumber: z.string().trim().min(1).max(64),
    expiryDate: z.string().trim().refine((v) => !Number.isNaN(Date.parse(v)), "Invalid expiryDate"),
    quantityReceived: z.number().int().min(1).max(1_000_000),
    unitCostPaise: z.number().int().min(0).max(100_000_000),
    mrpPaise: z.number().int().min(0).max(100_000_000),
    invoiceNumber: z.string().trim().max(80).optional(),
  })
  .strict();

export const dispenseMedicationSchema = z
  .object({
    patientId: idSchema,
    medicationId: idSchema,
    batchId: idSchema.optional(), // omit for automatic FEFO selection
    quantity: z.number().int().min(1).max(10_000),
    consultationId: idSchema.optional(),
    prescriptionRef: z.string().trim().max(120).optional(),
    allergyConflictAcked: z.boolean().optional(),
    allergyConflictReason: z.string().trim().max(500).optional(),
  })
  .strict();
