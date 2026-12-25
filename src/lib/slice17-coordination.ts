import { createHash, randomBytes } from "node:crypto";
import { hashPhoneHmac } from "./otp-crypto";
import { normalizeCanonicalPhone } from "./patient-identity";
import { badRequest } from "./errors";

/**
 * Pure security & compliance helpers for Slice 17:
 *  - Rural/CHW referral coordination (never replaces 108/112)
 *  - Append-only clinical safety incident reporting
 *  - Consent-scoped record sharing grants (opaque SHA-256 token only; excludes MH notes)
 *  - Privacy-protected voluntary blood donor registry (HMAC contact hash only)
 *  - THOTA 1994 / NOTTO-ROTTO-SOTTO organ referral log (zero autonomous allocation)
 */

export const SLICE17_DISCLAIMERS = {
  rural:
    "Rural clinic & CHW referral coordination log ONLY. For medical emergencies in India dial 112 / 108 immediately.",
  incidents:
    "Non-punitive, append-only safety incident & near-miss log. Entries cannot be modified or deleted via hims_app.",
  sharing:
    "Local consent-scoped sharing metadata ONLY. MentalHealthNote records are strictly excluded; opaque tokens are stored hashed (SHA-256) and displayed once at creation.",
  bloodDonors:
    "Privacy-protected voluntary registry: zero plaintext phone numbers stored or returned. Donor matching/serology requires licensed blood bank SOPs.",
  organReferrals:
    "THOTA 1994 authorized-body referral logistics ONLY (NOTTO / ROTTO / SOTTO). ZERO donor-recipient matching or autonomous organ allocation is implemented.",
} as const;

export const ALLOWED_SHARE_SCOPES = [
  "DEMOGRAPHICS",
  "APPOINTMENTS",
  "VITALS",
  "ALLERGIES",
  "PRESCRIPTIONS",
  "LAB_REPORTS",
  "DISCHARGE_SUMMARIES",
  "IMMUNIZATIONS",
] as const;

export function assertNoMentalHealthScope(scopes: readonly string[]): void {
  for (const s of scopes) {
    const up = s.toUpperCase();
    if (up.includes("MENTAL") || up.includes("PSYCH") || up.includes("MHCA")) {
      throw badRequest(
        "Mental health psychotherapy records cannot be shared via standard caregiver/doctor grants (MHCA 2017 exclusion)."
      );
    }
  }
}

export function generateShareAccessToken(): { rawToken: string; accessCodeHash: string } {
  const rawToken = `shg_${randomBytes(18).toString("base64url")}`;
  const accessCodeHash = createHash("sha256").update(rawToken, "utf8").digest("hex");
  return { rawToken, accessCodeHash };
}

export function hashDonorPhone(rawPhone: string): string {
  const canonical = normalizeCanonicalPhone(rawPhone);
  if (!canonical || canonical.length < 10) {
    throw badRequest("Enter a valid 10-digit Indian mobile number for HMAC hashing.");
  }
  return hashPhoneHmac(canonical);
}
