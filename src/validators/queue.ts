import { z } from "zod";

export const createKioskDeviceSchema = z
  .object({
    deviceCode: z
      .string()
      .trim()
      .min(2)
      .max(32)
      .regex(/^[A-Za-z0-9_-]+$/, "Device code may contain letters, numbers, '-' or '_'"),
    label: z.string().trim().min(2).max(80),
    departmentId: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .strict();

export const issueTokenSchema = z
  .object({
    slotId: z.string().trim().min(1).max(64),
    patientId: z.string().trim().min(1).max(64),
    visitType: z.enum(["NEW", "FOLLOW_UP"]).default("NEW"),
    channel: z.enum(["KIOSK", "RECEPTION", "REMOTE_PATIENT"]).default("RECEPTION"),
    reason: z.string().trim().min(3).max(240).default("OPD Consultation"),
    autoCheckIn: z.boolean().optional(),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

export const queueTokenActionSchema = z
  .object({
    action: z.enum([
      "RECALL",
      "HOLD",
      "RESUME",
      "START_CONSULT",
      "COMPLETE",
      "ESCALATE",
      "NO_SHOW",
      "CANCEL",
    ]),
    reason: z.string().trim().max(240).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.action === "ESCALATE" && (!val.reason || val.reason.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "Clinical escalation requires a reason of at least 5 characters",
      });
    }
  });

export const publicCodeParamSchema = z
  .string()
  .trim()
  .min(16)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);

export const publicFacilityCodeSchema = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .regex(/^[A-Za-z0-9_-]+$/);
