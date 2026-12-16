import { z } from "zod";

export const billItemCategories = [
  "CONSULTATION",
  "ROOM_BED",
  "PROCEDURE",
  "LABORATORY",
  "PHARMACY",
  "OTHER",
] as const;

export const paymentModes = [
  "CASH",
  "CARD",
  "UPI",
  "BANK_TRANSFER",
  "INSURANCE",
] as const;

const billItemBaseSchema = z.object({
  category: z.enum(billItemCategories),
  description: z.string().trim().min(2, "Description is required").max(200),
  quantity: z.coerce.number().int().min(1, "Quantity must be at least 1").max(1000),
  unitPricePaise: z.coerce
    .number()
    .int("Unit price must be integer paise")
    .min(0, "Unit price cannot be negative")
    .max(100000000),
});

export const billItemInputSchema = billItemBaseSchema.strict();

export const updateBillItemSchema = billItemBaseSchema.partial().strict();

export const createBillSchema = z
  .object({
    patientId: z.string().trim().min(1, "Patient is required"),
    admissionId: z.string().trim().min(1).optional().nullable(),
    appointmentId: z.string().trim().min(1).optional().nullable(),
    discountPaise: z.coerce.number().int().min(0).default(0),
    taxRateBps: z.coerce.number().int().min(0).max(10000).default(0),
    items: z.array(billItemInputSchema).max(50).default([]),
  })
  .strict();

export const updateBillAdjustmentsSchema = z
  .object({
    discountPaise: z.coerce.number().int().min(0).optional(),
    taxRateBps: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .strict();

export const recordPaymentSchema = z
  .object({
    amountPaise: z.coerce
      .number()
      .int("Payment amount must be integer paise")
      .positive("Payment amount must be greater than zero"),
    mode: z.enum(paymentModes),
    reference: z.string().trim().max(120).optional().nullable(),
    paidAt: z
      .string()
      .trim()
      .optional()
      .refine((val) => !val || !Number.isNaN(Date.parse(val)), "Invalid payment date"),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.mode !== "CASH" && (!data.reference || data.reference.trim().length < 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reference"],
        message: "Payment reference/receipt number is required for non-cash modes",
      });
    }
  });
