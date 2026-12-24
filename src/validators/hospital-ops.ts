import { z } from "zod";

export const bloodGroupSchema = z.enum([
  "A_POS",
  "A_NEG",
  "B_POS",
  "B_NEG",
  "AB_POS",
  "AB_NEG",
  "O_POS",
  "O_NEG",
]);

export const createOtBookingSchema = z
  .object({
    otRoom: z.string().trim().min(2).max(60),
    patientId: z.string().trim().min(1).max(128),
    surgeonId: z.string().trim().min(1).max(128),
    procedureName: z.string().trim().min(2).max(200),
    scheduledStart: z.string().trim().refine((v) => !Number.isNaN(Date.parse(v)), "Invalid scheduledStart"),
    scheduledEnd: z.string().trim().refine((v) => !Number.isNaN(Date.parse(v)), "Invalid scheduledEnd"),
    whoChecklistPassed: z.boolean().default(false),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const createBloodUnitSchema = z
  .object({
    bagNumber: z.string().trim().min(2).max(64),
    bloodGroup: bloodGroupSchema,
    component: z.enum(["WHOLE", "PRBC", "FFP", "PLATELETS"]),
    expiryDate: z.string().trim().refine((v) => !Number.isNaN(Date.parse(v)), "Invalid expiryDate"),
  })
  .strict();

export const issueBloodUnitSchema = z
  .object({
    patientId: z.string().trim().min(1).max(128),
    recipientBloodGroup: bloodGroupSchema,
  })
  .strict();

export const createAmbulanceSchema = z
  .object({
    vehicleNumber: z.string().trim().min(3).max(40),
    driverName: z.string().trim().min(2).max(120),
    contactPhone: z.string().trim().min(7).max(20),
  })
  .strict();

export const dispatchAmbulanceSchema = z
  .object({
    ambulanceId: z.string().trim().min(1).max(128),
    patientId: z.string().trim().min(1).max(128).optional(),
    destination: z.string().trim().min(2).max(200),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();
