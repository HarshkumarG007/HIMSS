import { z } from "zod";
import { PLATFORM_FEATURE_KEYS } from "@/lib/platform-security/catalog";

export const platformFeatureKeySchema = z.enum(PLATFORM_FEATURE_KEYS);

export const platformLoginSchema = z
  .object({
    email: z.string().trim().email().max(200),
    password: z.string().min(1).max(200),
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

export const platformStepUpSchema = z
  .object({
    totpCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "TOTP code must be 6 digits")
      .optional(),
    recoveryCode: z.string().trim().min(6).max(32).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.totpCode) !== Boolean(v.recoveryCode), {
    message: "Provide exactly one of totpCode or recoveryCode.",
  });

export const updateFeaturePolicySchema = z
  .object({
    version: z.number().int().min(1),
    devEnabled: z.boolean().optional(),
    demoEnabled: z.boolean().optional(),
    pilotEnabled: z.boolean().optional(),
    prodEnabled: z.boolean().optional(),
    killSwitchActive: z.boolean().optional(),
    allowedOrgIds: z.array(z.string().trim().min(3).max(64)).max(50).optional(),
    allowedRoles: z
      .array(
        z.enum([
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
      .max(8)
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

export const createPlatformApprovalSchema = z
  .object({
    actionType: z.enum([
      "RELEASE_GATE_ENABLE_PROD",
      "RELEASE_GLOBAL_LOCKDOWN",
      "ASSIGN_CLINICAL_APPROVAL_REF",
      "ASSIGN_REGULATORY_APPROVAL_REF",
    ]),
    targetFeatureKey: platformFeatureKeySchema.optional(),
    payloadJson: z.record(z.string(), z.unknown()).default({}),
    reason: z.string().trim().min(5).max(500),
    expiresInHours: z.number().int().min(1).max(72).default(24),
  })
  .strict();

export const decidePlatformApprovalSchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    decisionNote: z.string().trim().min(5).max(500),
  })
  .strict();
