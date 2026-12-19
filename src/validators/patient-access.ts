import { z } from "zod";

const phoneRegex = /^[+0-9()\-\s]{10,20}$/;

export const phoneSchema = z
  .string()
  .transform((v) => v.normalize("NFKC").trim())
  .pipe(
    z
      .string()
      .regex(phoneRegex, "Enter a valid mobile number")
      .refine((v) => {
        const d = v.replace(/\D/g, "");
        return d.length >= 10 && d.length <= 15;
      }, "Enter a valid 10–15 digit mobile number")
  );

export const canonicalIndianMobileSchema = z
  .string()
  .regex(
    /^[6-9]\d{9}$/,
    "Enter a canonical 10-digit Indian mobile number without spaces, hyphens, or country code"
  );

export const NOTIFICATION_CONSENT_SOURCES = [
  "RECEPTION_OPT_IN",
  "RECEPTION_OPT_OUT",
  "GUEST_BOOKING_FORM",
  "KIOSK_FORM",
  "PATIENT_PORTAL",
  "PAPER_FORM_VERIFIED",
  "IVR_OPT_IN",
  "IVR_OPT_OUT",
  "OPT_OUT_WEBHOOK",
] as const;

export const consentSourceSchema = z.enum(NOTIFICATION_CONSENT_SOURCES);

export const publicSlotsQuerySchema = z.object({
  facilityCode: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/),
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  departmentId: z.string().trim().min(1).max(64).optional(),
  doctorId: z.string().trim().min(1).max(64).optional(),
});

export const guestOtpRequestSchema = z
  .object({
    facilityCode: z
      .string()
      .trim()
      .min(2)
      .max(32)
      .regex(/^[A-Za-z0-9_-]+$/),
    phone: phoneSchema,
    honeypot: z.string().max(100).optional(),
  })
  .strict();

export const remoteGuestBookSchema = z
  .object({
    facilityCode: z
      .string()
      .trim()
      .min(2)
      .max(32)
      .regex(/^[A-Za-z0-9_-]+$/),
    slotId: z.string().trim().min(1).max(64),
    fullName: z.string().trim().min(2).max(120),
    phone: phoneSchema,
    ageYears: z.coerce.number().int().min(0).max(125),
    gender: z.enum(["MALE", "FEMALE", "OTHER"]),
    visitType: z.enum(["NEW", "FOLLOW_UP"]).default("NEW"),
    reason: z.string().trim().min(3).max(240).default("OPD Consultation"),
    challengeId: z
      .string()
      .trim()
      .min(8)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/),
    verificationCode: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit verification code"),
    smsConsent: z.boolean().optional(),
    whatsappConsent: z.boolean().optional(),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
    honeypot: z.string().max(100).optional(),
  })
  .strict();

export const kioskBookSchema = z
  .object({
    slotId: z.string().trim().min(1).max(64),
    fullName: z.string().trim().min(2).max(120),
    phone: phoneSchema,
    ageYears: z.coerce.number().int().min(0).max(125),
    gender: z.enum(["MALE", "FEMALE", "OTHER"]),
    visitType: z.enum(["NEW", "FOLLOW_UP"]).default("NEW"),
    reason: z.string().trim().min(3).max(240).default("Walk-in OPD Consultation"),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict();

export const kioskCheckInSchema = z
  .object({
    accessCode: z
      .string()
      .trim()
      .min(16)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/),
  })
  .strict();

export const facilityAnnouncementSchema = z
  .object({
    announcement: z.string().trim().max(240).nullable(),
  })
  .strict();
