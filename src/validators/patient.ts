import { z } from "zod";
import { phoneSchema } from "./common";

const patientBaseSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required").max(120),
  dateOfBirth: z
    .string()
    .trim()
    .optional()
    .nullable()
    .refine((val) => {
      if (!val) return true;
      const ms = Date.parse(val);
      if (Number.isNaN(ms)) return false;
      const now = Date.now();
      const maxAgeMs = 125 * 365.25 * 24 * 60 * 60 * 1000;
      return ms <= now && ms >= now - maxAgeMs;
    }, "Date of birth must be valid and not in the future"),
  ageYears: z.coerce
    .number()
    .int("Age must be a whole number")
    .min(0, "Age cannot be negative")
    .max(130, "Age cannot exceed 130"),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]),
  phone: phoneSchema,
  address: z.string().trim().min(5, "Address is required").max(300),
  emergencyContactName: z
    .string()
    .trim()
    .min(2, "Emergency contact name is required")
    .max(120),
  emergencyContactPhone: phoneSchema,
});

export const createPatientSchema = patientBaseSchema.strict();

export const updatePatientSchema = patientBaseSchema.partial().strict();
