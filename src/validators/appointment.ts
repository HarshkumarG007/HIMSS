import { z } from "zod";

export const MAX_BOOKING_HORIZON_DAYS = 90;

export const appointmentStatuses = [
  "BOOKED",
  "CONFIRMED",
  "CHECKED_IN",
  "COMPLETED",
  "CANCELLED",
] as const;

export const createAppointmentSchema = z
  .object({
    patientId: z.string().trim().min(1, "Patient is required"),
    doctorId: z.string().trim().min(1, "Doctor is required"),
    department: z.string().trim().min(2, "Department is required").max(80),
    scheduledAt: z
      .string()
      .trim()
      .refine((val) => !Number.isNaN(Date.parse(val)), "Valid appointment date and time is required"),
    reason: z.string().trim().min(3, "Appointment reason is required").max(300),
  })
  .strict();

export const updateAppointmentStatusSchema = z
  .object({
    status: z.enum(appointmentStatuses),
  })
  .strict();
