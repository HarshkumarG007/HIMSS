import { z } from "zod";

const httpsUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((val) => {
    try {
      const u = new URL(val);
      return u.protocol === "https:" && u.username === "" && u.password === "";
    } catch {
      return false;
    }
  }, "Meeting URL must be a valid https:// URL without credentials");

export const createTeleconsultSchema = z
  .object({
    patientId: z.string().trim().min(1).max(128),
    doctorId: z.string().trim().min(1).max(128),
    meetingUrl: httpsUrlSchema.optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const transitionTeleconsultSchema = z
  .object({
    status: z.enum(["CONSENTED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]),
    patientConsentGiven: z.boolean().optional(),
    identityVerified: z.boolean().optional(),
    guidelinesChecked: z.boolean().optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();
