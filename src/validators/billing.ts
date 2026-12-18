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

export const paymentKinds = ["PAYMENT", "REFUND"] as const;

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

export const billItemInputSchema = billItemBaseSchema
  .strict()
  .superRefine((data, ctx) => {
    const lineTotal = data.quantity * data.unitPricePaise;
    if (!Number.isSafeInteger(lineTotal) || lineTotal > 1_000_000_000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantity"],
        message: "Line item total cannot exceed ₹1,00,00,000 (1,000,000,000 paise)",
      });
    }
  });

export const updateBillItemSchema = billItemBaseSchema
  .partial()
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.quantity !== undefined &&
      data.unitPricePaise !== undefined &&
      data.quantity * data.unitPricePaise > 1_000_000_000
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantity"],
        message: "Line item total cannot exceed ₹1,00,00,000 (1,000,000,000 paise)",
      });
    }
  });

export const createBillSchema = z
  .object({
    patientId: z.string().trim().min(1, "Patient is required"),
    admissionId: z.string().trim().min(1).optional().nullable(),
    appointmentId: z.string().trim().min(1).optional().nullable(),
    discountPaise: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
    taxRateBps: z.coerce.number().int().min(0).max(10000).default(0),
    items: z.array(billItemInputSchema).max(50).default([]),
  })
  .strict()
  .superRefine((data, ctx) => {
    const subtotal = data.items.reduce(
      (sum, item) => sum + item.quantity * item.unitPricePaise,
      0
    );
    const taxable = Math.max(0, subtotal - data.discountPaise);
    const tax = Math.floor((taxable * data.taxRateBps + 5000) / 10000);
    if (subtotal > 2_147_483_647 || taxable + tax > 2_147_483_647) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: "Combined bill total exceeds supported 32-bit maximum amount",
      });
    }
  });

export const updateBillAdjustmentsSchema = z
  .object({
    discountPaise: z.coerce.number().int().min(0).max(2_147_483_647).optional(),
    taxRateBps: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .strict();

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8, "Idempotency-Key must be at least 8 characters")
  .max(128, "Idempotency-Key cannot exceed 128 characters")
  .regex(
    /^[A-Za-z0-9._:-]+$/,
    "Idempotency-Key may only contain letters, digits, '.', '_', ':', or '-'"
  );

export const recordPaymentSchema = z
  .object({
    kind: z.enum(paymentKinds).default("PAYMENT"),
    amountPaise: z.coerce
      .number()
      .int("Payment amount must be integer paise")
      .positive("Payment amount must be greater than zero")
      .max(2_147_483_647, "Payment amount exceeds supported maximum"),
    mode: z.enum(paymentModes),
    reference: z.string().trim().max(120).optional().nullable(),
    reason: z.string().trim().max(300).optional().nullable(),
    idempotencyKey: idempotencyKeySchema.optional().nullable(),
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
    if (data.kind === "REFUND" && (!data.reason || data.reason.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "Refund reason must be at least 5 characters",
      });
    }
  });

export const recordRefundSchema = z
  .object({
    amountPaise: z.coerce
      .number()
      .int("Refund amount must be integer paise")
      .positive("Refund amount must be greater than zero")
      .max(2_147_483_647, "Refund amount exceeds supported maximum"),
    mode: z.enum(paymentModes),
    reference: z.string().trim().max(120).optional().nullable(),
    reason: z
      .string()
      .trim()
      .min(5, "Refund reason must be at least 5 characters")
      .max(300, "Refund reason cannot exceed 300 characters"),
    idempotencyKey: idempotencyKeySchema.optional().nullable(),
    paidAt: z
      .string()
      .trim()
      .optional()
      .refine((val) => !val || !Number.isNaN(Date.parse(val)), "Invalid refund date"),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.mode !== "CASH" && (!data.reference || data.reference.trim().length < 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reference"],
        message: "Reference/receipt number is required for non-cash refunds",
      });
    }
  });
