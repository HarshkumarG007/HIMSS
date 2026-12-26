import { z } from "zod";
import { isWithinPasswordByteLimit } from "@/lib/password";
import { PLATFORM_FEATURE_KEYS } from "@/lib/platform-security/catalog";

const TENANT_OR_WILDCARD_RE = /^(\*|[a-zA-Z0-9_-]{3,64})$/;

export const platformFeatureKeySchema = z.enum(PLATFORM_FEATURE_KEYS);

export const platformLoginSchema = z
  .object({
    email: z.string().trim().email().max(200),
    password: z
      .string()
      .min(1)
      .max(200)
      .refine((v) => isWithinPasswordByteLimit(v), "Password exceeds maximum byte length."),
  })
  .strict();

export const platformMfaVerifySchema = z
  .object({
    challengeToken: z.string().trim().min(20).max(2048),
    totpCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "TOTP code must be 6 digits")
      .optional(),
    recoveryCode: z.string().trim().min(6).max(32).optional(),
    deviceLabel: z.string().trim().min(1).max(80).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.totpCode) !== Boolean(v.recoveryCode), {
    message: "Provide exactly one of totpCode or recoveryCode.",
  });

/** Privileged step-up MFA strictly requires live TOTP (recovery codes disallowed). */
export const platformStepUpSchema = z
  .object({
    totpCode: z.string().trim().regex(/^\d{6}$/, "TOTP code must be 6 digits"),
  })
  .strict();

export const platformPasskeyChallengeSchema = z
  .object({
    email: z.string().trim().email().max(200),
  })
  .strict();

export const platformPasskeyVerifySchema = z
  .object({
    credentialId: z.string().trim().min(8).max(512),
    clientDataJSONB64Url: z.string().trim().min(16).max(4096),
    authenticatorDataB64Url: z.string().trim().min(48).max(4096),
    signatureB64Url: z.string().trim().min(16).max(2048),
    deviceLabel: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const updateFeaturePolicySchema = z
  .object({
    version: z.number().int().min(1),
    devEnabled: z.boolean().optional(),
    demoEnabled: z.boolean().optional(),
    pilotEnabled: z.boolean().optional(),
    prodEnabled: z.boolean().optional(),
    killSwitchActive: z.boolean().optional(),
    allowedOrgIds: z
      .array(z.string().trim().regex(TENANT_OR_WILDCARD_RE, "Invalid org ID or wildcard."))
      .max(50)
      .optional(),
    allowedRoles: z
      .array(
        z.enum([
          "*",
          "ADMIN",
          "RECEPTION",
          "DOCTOR",
          "NURSE",
          "PHARMACIST",
          "LAB_TECH",
          "BILLING_CLERK",
          "PRIVACY_OFFICER",
        ])
      )
      .max(9)
      .optional(),
    reviewExpiresAt: z.string().datetime().nullable().optional(),
    reason: z.string().trim().min(5).max(500),
  })
  .strict();

export const platformLockdownSchema = z
  .object({
    active: z.boolean(),
    reason: z.string().trim().min(5).max(500),
    approvalRequestId: z.string().trim().min(5).max(64).optional(),
  })
  .strict();

const emptyPayloadSchema = z.object({}).strict();
const enableProdPayloadSchema = z
  .object({
    reviewExpiresAt: z.string().datetime(),
    allowedOrgIds: z
      .array(z.string().trim().regex(TENANT_OR_WILDCARD_RE))
      .min(1)
      .max(50),
    allowedRoles: z
      .array(
        z.enum([
          "*",
          "ADMIN",
          "RECEPTION",
          "DOCTOR",
          "NURSE",
          "PHARMACIST",
          "LAB_TECH",
          "BILLING_CLERK",
          "PRIVACY_OFFICER",
        ])
      )
      .min(1)
      .max(9),
  })
  .strict();
const approvalRefPayloadSchema = z
  .object({
    approvalRef: z.string().trim().min(5).max(200),
  })
  .strict();

export const createPlatformApprovalSchema = z.discriminatedUnion("actionType", [
  z
    .object({
      actionType: z.literal("RELEASE_GLOBAL_LOCKDOWN"),
      targetFeatureKey: z.undefined().optional(),
      payloadJson: emptyPayloadSchema.default({}),
      reason: z.string().trim().min(5).max(500),
      expiresInHours: z.number().int().min(1).max(72).default(24),
    })
    .strict(),
  z
    .object({
      actionType: z.literal("RELEASE_GATE_ENABLE_PROD"),
      targetFeatureKey: platformFeatureKeySchema,
      payloadJson: enableProdPayloadSchema,
      reason: z.string().trim().min(5).max(500),
      expiresInHours: z.number().int().min(1).max(72).default(24),
    })
    .strict(),
  z
    .object({
      actionType: z.literal("ASSIGN_CLINICAL_APPROVAL_REF"),
      targetFeatureKey: platformFeatureKeySchema,
      payloadJson: approvalRefPayloadSchema,
      reason: z.string().trim().min(5).max(500),
      expiresInHours: z.number().int().min(1).max(72).default(24),
    })
    .strict(),
  z
    .object({
      actionType: z.literal("ASSIGN_REGULATORY_APPROVAL_REF"),
      targetFeatureKey: platformFeatureKeySchema,
      payloadJson: approvalRefPayloadSchema,
      reason: z.string().trim().min(5).max(500),
      expiresInHours: z.number().int().min(1).max(72).default(24),
    })
    .strict(),
]);

export const decidePlatformApprovalSchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    decisionNote: z.string().trim().min(5).max(500),
  })
  .strict();
