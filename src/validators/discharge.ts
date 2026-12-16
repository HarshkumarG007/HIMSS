import { z } from "zod";

export const createDischargeSchema = z
  .object({
    admissionId: z.string().trim().min(1, "Admission is required"),
    dischargeAt: z
      .string()
      .trim()
      .optional()
      .refine(
        (val) => !val || !Number.isNaN(Date.parse(val)),
        "Invalid discharge date/time"
      ),
    diagnosis: z.string().trim().min(2, "Final diagnosis is required").max(1000),
    summary: z.string().trim().min(5, "Discharge summary is required").max(3000),
    advice: z.string().trim().min(2, "Discharge advice is required").max(2000),
    followUp: z.string().trim().max(1000).optional().nullable(),
    allowPendingDuesOverride: z.boolean().optional().default(false),
    overrideReason: z.string().trim().max(500).optional().nullable(),
  })
  .strict();
