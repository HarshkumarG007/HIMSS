import { z } from "zod";

export const createWardSchema = z
  .object({
    name: z.string().trim().min(2, "Ward name is required").max(100),
    type: z.enum(["GENERAL", "SEMI_PRIVATE", "PRIVATE", "ICU", "EMERGENCY"]),
    description: z.string().trim().max(300).optional().nullable(),
    dailyRatePaise: z.coerce.number().int().min(0).max(50000000),
  })
  .strict();

export const createBedSchema = z
  .object({
    wardId: z.string().trim().min(1, "Ward is required"),
    roomNumber: z.string().trim().min(1, "Room number is required").max(30),
    bedNumber: z.string().trim().min(1, "Bed number is required").max(30),
    type: z.enum(["GENERAL", "SEMI_PRIVATE", "PRIVATE", "ICU"]),
    dailyRatePaise: z.coerce.number().int().min(0).max(50000000),
  })
  .strict();

export const updateBedStatusSchema = z
  .object({
    status: z.enum(["AVAILABLE", "CLEANING", "MAINTENANCE"]),
  })
  .strict();

export const createAdmissionSchema = z
  .object({
    patientId: z.string().trim().min(1, "Patient is required"),
    attendingDoctorId: z.string().trim().min(1, "Attending doctor is required"),
    bedId: z.string().trim().min(1, "Bed selection is required"),
    department: z.string().trim().min(2, "Department is required").max(80),
    admissionAt: z
      .string()
      .trim()
      .optional()
      .refine(
        (val) => !val || !Number.isNaN(Date.parse(val)),
        "Invalid admission timestamp"
      ),
    reason: z.string().trim().min(3, "Admission reason is required").max(400),
  })
  .strict();
