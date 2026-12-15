import { z } from "zod";
import { phoneSchema } from "./common";

export const createPatientSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required").max(120),
  dateOfBirth: z
    .string()
    .trim()
    .optional()
    .nullable()
    .refine(
      (val) => !val || !Number.isNaN(Date.parse(val)),
      "Invalid date of birth"
    ),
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

export const updatePatientSchema = createPatientSchema.partial();
