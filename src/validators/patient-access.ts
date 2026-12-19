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

export const consentSourceSchema = z
  .string()
  .trim()
  .min(3, "Consent source must be at least 3 characters")
  .max(80, "Consent source must be at most 80 characters")
  .regex(/^[A-Za-z0-9 _./:-]+$/, "Consent source contains invalid characters")
  .refine(
    (v) => !/\d{7,}/.test(v),
    "Consent source must not contain phone numbers or long numeric sequences"
  );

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
