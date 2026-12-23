import { z } from "zod";

const totpCodeField = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter a valid 6-digit authenticator code");

const challengeTokenField = z
  .string()
  .trim()
  .min(20, "Invalid MFA challenge token")
  .max(256, "Invalid MFA challenge token");

const recoveryCodeField = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9\s-]{10,20}$/, "Enter a valid recovery code");

export const mfaEnrollStartSchema = z
  .object({
    challengeToken: challengeTokenField.optional(),
  })
  .strict();

export const mfaEnrollVerifySchema = z
  .object({
    code: totpCodeField,
    challengeToken: challengeTokenField.optional(),
  })
  .strict();

export const mfaChallengeVerifySchema = z
  .object({
    challengeToken: challengeTokenField,
    code: totpCodeField.optional(),
    recoveryCode: recoveryCodeField.optional(),
  })
  .strict()
  .refine((v) => Boolean(v.code) !== Boolean(v.recoveryCode), {
    message: "Provide either a 6-digit authenticator code or a recovery code",
  });

export const mfaDisableSchema = z
  .object({
    password: z.string().min(1, "Current password is required").max(128),
    code: totpCodeField.optional(),
    recoveryCode: recoveryCodeField.optional(),
  })
  .strict()
  .refine((v) => Boolean(v.code) !== Boolean(v.recoveryCode), {
    message: "Provide either a 6-digit authenticator code or a recovery code",
  });
