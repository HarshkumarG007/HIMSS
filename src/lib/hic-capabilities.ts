import type {
  CareServiceCategory,
  CredentialType,
  CredentialVerificationStatus,
  PractitionerType,
} from "@/generated/prisma/client";
import { conflict, forbidden } from "./errors";

/**
 * Capability-Based, Credential-Aware Practitioner Authorization Engine (ADR-032).
 *
 * CRITICAL BOUNDARIES:
 *  - UserRole alone NEVER grants clinical scope for allied / integrative / mental-health actions.
 *  - Explicit `legacyGrandfathered*` fields apply ONLY to pre-cutover approved accounts and expire
 *    deterministically at `legacyGrandfatheredUntil`.
 *  - Mental-health practitioner tiers are strictly differentiated:
 *      - `PSYCHIATRIST_MD` -> clinical psychiatry, screening, psychotherapy notes, escalation
 *      - `CLINICAL_PSYCHOLOGIST_RCI` -> psychological assessment & notes (NO prescribing)
 *      - `COUNSELLOR_UNREGULATED` -> supportive wellness counselling ONLY (NO diagnosis/prescribing)
 */

export type HicCapability =
  | "ALLOPATHIC_PRESCRIBE"
  | "NUTRITION_PLAN_WRITE"
  | "PHYSIO_PLAN_WRITE"
  | "YOGA_NATUROPATHY_PLAN_WRITE"
  | "MENTAL_HEALTH_PSYCHIATRIC_CARE"
  | "MENTAL_HEALTH_THERAPY_NOTES"
  | "MENTAL_HEALTH_WELLNESS_COUNSELLING"
  | "PREVENTIVE_REVIEW_SIGN"
  | "GROUP_SESSION_LEAD"
  | "CARE_PLAN_PHYSICIAN_REVIEW";

export const CAPABILITY_ALLOWED_CREDENTIALS: Readonly<
  Record<HicCapability, readonly CredentialType[]>
> = {
  ALLOPATHIC_PRESCRIBE: ["MBBS_MD_SMC"],
  NUTRITION_PLAN_WRITE: ["REGISTERED_DIETITIAN_IDA", "MBBS_MD_SMC"],
  PHYSIO_PLAN_WRITE: ["BPT_MPT_PHYSIO", "MBBS_MD_SMC"],
  YOGA_NATUROPATHY_PLAN_WRITE: ["BNYS_AYUSH", "YOGA_THERAPIST_CERT", "MBBS_MD_SMC"],
  MENTAL_HEALTH_PSYCHIATRIC_CARE: ["PSYCHIATRIST_MD"],
  MENTAL_HEALTH_THERAPY_NOTES: [
    "PSYCHIATRIST_MD",
    "CLINICAL_PSYCHOLOGIST_RCI",
    "COUNSELLOR_UNREGULATED",
  ],
  MENTAL_HEALTH_WELLNESS_COUNSELLING: [
    "PSYCHIATRIST_MD",
    "CLINICAL_PSYCHOLOGIST_RCI",
    "COUNSELLOR_UNREGULATED",
  ],
  PREVENTIVE_REVIEW_SIGN: ["PREVENTIVE_MEDICINE_MD", "MBBS_MD_SMC"],
  GROUP_SESSION_LEAD: [
    "BNYS_AYUSH",
    "YOGA_THERAPIST_CERT",
    "BPT_MPT_PHYSIO",
    "REGISTERED_DIETITIAN_IDA",
    "PREVENTIVE_MEDICINE_MD",
    "MBBS_MD_SMC",
  ],
  CARE_PLAN_PHYSICIAN_REVIEW: ["MBBS_MD_SMC", "PREVENTIVE_MEDICINE_MD", "PSYCHIATRIST_MD"],
};

export const SERVICE_CATEGORY_TO_CAPABILITY: Readonly<
  Record<CareServiceCategory, HicCapability>
> = {
  MEDICAL_ALLOPATHIC: "ALLOPATHIC_PRESCRIBE",
  NUTRITION_DIETETICS: "NUTRITION_PLAN_WRITE",
  PHYSIOTHERAPY_REHAB: "PHYSIO_PLAN_WRITE",
  YOGA_NATUROPATHY: "YOGA_NATUROPATHY_PLAN_WRITE",
  MENTAL_WELLNESS: "MENTAL_HEALTH_THERAPY_NOTES",
  PREVENTIVE_HEALTH: "PREVENTIVE_REVIEW_SIGN",
  LIFESTYLE_MANAGEMENT: "YOGA_NATUROPATHY_PLAN_WRITE",
};

/**
 * Legacy grandfathering ONLY covers baseline allopathic OPD actions on explicitly
 * approved pre-cutover accounts — NEVER Phase 19–21 allied or mental-health specialties.
 */
const LEGACY_GRANDFATHER_CAPABILITIES = new Set<HicCapability>([
  "ALLOPATHIC_PRESCRIBE",
  "CARE_PLAN_PHYSICIAN_REVIEW",
]);

export interface CredentialSnapshot {
  id: string;
  facilityId: string;
  credentialType: CredentialType;
  verificationStatus: CredentialVerificationStatus;
  expiresAt: Date | null;
}

export interface PractitionerContext {
  doctorId: string;
  facilityId: string;
  practitionerType: PractitionerType;
  active: boolean;
  legacyGrandfathered: boolean;
  legacyGrandfatheredAt: Date | null;
  legacyGrandfatheredUntil: Date | null;
  legacyGrandfatheredApprovedById: string | null;
  credentials: readonly CredentialSnapshot[];
}

export type CapabilityReason =
  | "VERIFIED_CREDENTIAL"
  | "LEGACY_GRANDFATHERED"
  | "MISSING"
  | "EXPIRED"
  | "SUSPENDED"
  | "WRONG_FACILITY"
  | "INACTIVE_PRACTITIONER"
  | "GRANDFATHER_EXPIRED";

export interface CapabilityCheckResult {
  allowed: boolean;
  reason: CapabilityReason;
  credentialId: string | null;
  credentialType: CredentialType | null;
  tierLabel: string | null;
}

export function describeMentalHealthTier(
  credentialType: CredentialType | null
): string | null {
  switch (credentialType) {
    case "PSYCHIATRIST_MD":
      return "Psychiatrist (MD — Medical & Psychiatric Scope)";
    case "CLINICAL_PSYCHOLOGIST_RCI":
      return "Clinical Psychologist (RCI — Non-Prescribing Assessment & Therapy)";
    case "COUNSELLOR_UNREGULATED":
      return "Wellness Counsellor (Unregulated — Supportive Counselling Only, No Diagnosis/Prescribing)";
    default:
      return null;
  }
}

export function evaluatePractitionerCapability(
  practitioner: PractitionerContext | null | undefined,
  requiredCapability: HicCapability,
  activeFacilityId: string,
  now: Date = new Date()
): CapabilityCheckResult {
  if (!practitioner) {
    return {
      allowed: false,
      reason: "MISSING",
      credentialId: null,
      credentialType: null,
      tierLabel: null,
    };
  }
  if (!practitioner.active) {
    return {
      allowed: false,
      reason: "INACTIVE_PRACTITIONER",
      credentialId: null,
      credentialType: null,
      tierLabel: null,
    };
  }
  if (practitioner.facilityId !== activeFacilityId) {
    return {
      allowed: false,
      reason: "WRONG_FACILITY",
      credentialId: null,
      credentialType: null,
      tierLabel: null,
    };
  }

  const allowedTypes = new Set(CAPABILITY_ALLOWED_CREDENTIALS[requiredCapability]);
  const scopedCreds = practitioner.credentials.filter(
    (c) => c.facilityId === activeFacilityId && allowedTypes.has(c.credentialType)
  );

  let sawExpired = false;
  let sawSuspended = false;

  for (const cred of scopedCreds) {
    if (cred.verificationStatus === "SUSPENDED" || cred.verificationStatus === "REJECTED") {
      sawSuspended = true;
      continue;
    }
    if (cred.verificationStatus === "EXPIRED") {
      sawExpired = true;
      continue;
    }
    if (cred.verificationStatus === "VERIFIED") {
      if (cred.expiresAt && cred.expiresAt.getTime() <= now.getTime()) {
        sawExpired = true;
        continue;
      }
      return {
        allowed: true,
        reason: "VERIFIED_CREDENTIAL",
        credentialId: cred.id,
        credentialType: cred.credentialType,
        tierLabel: describeMentalHealthTier(cred.credentialType),
      };
    }
  }

  if (
    LEGACY_GRANDFATHER_CAPABILITIES.has(requiredCapability) &&
    practitioner.practitionerType === "ALLOPATHIC" &&
    practitioner.legacyGrandfathered &&
    practitioner.legacyGrandfatheredApprovedById &&
    practitioner.legacyGrandfatheredAt
  ) {
    if (
      practitioner.legacyGrandfatheredUntil &&
      practitioner.legacyGrandfatheredUntil.getTime() <= now.getTime()
    ) {
      return {
        allowed: false,
        reason: "GRANDFATHER_EXPIRED",
        credentialId: null,
        credentialType: null,
        tierLabel: null,
      };
    }
    return {
      allowed: true,
      reason: "LEGACY_GRANDFATHERED",
      credentialId: null,
      credentialType: null,
      tierLabel: null,
    };
  }

  const reason: CapabilityReason = sawSuspended
    ? "SUSPENDED"
    : sawExpired
      ? "EXPIRED"
      : "MISSING";

  return {
    allowed: false,
    reason,
    credentialId: null,
    credentialType: null,
    tierLabel: null,
  };
}

/**
 * Throws 403 for inactive / cross-facility practitioner mismatches,
 * or 409 CREDENTIAL_UNVERIFIED with an explicit machine-readable reason
 * (`MISSING` | `EXPIRED` | `SUSPENDED` | `GRANDFATHER_EXPIRED`).
 */
export function assertPractitionerCapability(
  practitioner: PractitionerContext | null | undefined,
  requiredCapability: HicCapability,
  activeFacilityId: string,
  now: Date = new Date()
): CapabilityCheckResult {
  const result = evaluatePractitionerCapability(
    practitioner,
    requiredCapability,
    activeFacilityId,
    now
  );
  if (result.allowed) {
    return result;
  }
  if (result.reason === "WRONG_FACILITY" || result.reason === "INACTIVE_PRACTITIONER") {
    throw forbidden(
      `Practitioner is not authorized at this facility for ${requiredCapability}`
    );
  }
  const detailReason =
    result.reason === "GRANDFATHER_EXPIRED" ? "EXPIRED" : result.reason;
  throw conflict(
    `Practitioner credential check failed for ${requiredCapability} (${result.reason})`,
    "CREDENTIAL_UNVERIFIED",
    { capability: requiredCapability, reason: detailReason }
  );
}
