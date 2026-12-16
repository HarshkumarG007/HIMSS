import { z } from "zod";
import { phoneSchema } from "./common";

const doctorBaseSchema = z.object({
  userId: z.string().trim().min(1).optional().nullable(),
  name: z.string().trim().min(2, "Doctor name is required").max(120),
  department: z.string().trim().min(2, "Department is required").max(80),
  speciality: z.string().trim().min(2, "Speciality is required").max(120),
  phone: phoneSchema,
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  availability: z.string().trim().min(2, "Availability is required").max(160),
  consultationFeePaise: z.coerce
    .number()
    .int()
    .min(0, "Fee cannot be negative")
    .max(10000000)
    .default(50000),
  active: z.boolean().optional().default(true),
});

export const createDoctorSchema = doctorBaseSchema.strict();

export const updateDoctorSchema = doctorBaseSchema.partial().strict();
