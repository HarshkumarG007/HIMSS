import { z } from "zod";

export const prescriptionItemSchema = z
  .object({
    medicineName: z.string().trim().min(1, "Medicine name is required").max(120),
    dosage: z.string().trim().min(1, "Dosage is required").max(60),
    frequency: z.string().trim().min(1, "Frequency is required").max(60),
    duration: z.string().trim().min(1, "Duration is required").max(60),
    instructions: z.string().trim().max(200).optional().nullable(),
  })
  .strict();

export const createConsultationSchema = z
  .object({
    appointmentId: z.string().trim().min(1, "Appointment ID is required"),
    symptoms: z.string().trim().min(2, "Symptoms are required").max(2000),
    diagnosis: z.string().trim().min(2, "Diagnosis is required").max(1000),
    icd10Code: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .pipe(
        z.string().regex(/^[A-Z][0-9][0-9AB](\.[0-9A-Z]{1,4})?$/, "Invalid ICD-10-CM code format")
      )
      .optional()
      .nullable(),
    notes: z.string().trim().min(2, "Clinical notes are required").max(3000),
    advice: z.string().trim().min(2, "Advice is required").max(2000),
    prescriptions: z.array(prescriptionItemSchema).max(30).default([]),
    allergyConflictAck: z
      .object({
        acknowledged: z.literal(true),
        reason: z
          .string()
          .trim()
          .min(5, "Acknowledgement reason must be at least 5 characters")
          .max(400),
        conflictDigest: z
          .string()
          .trim()
          .regex(/^[a-f0-9]{64}$/, "Valid conflict digest is required to prevent ack replay"),
      })
      .strict()
      .optional(),
  })
  .strict();
