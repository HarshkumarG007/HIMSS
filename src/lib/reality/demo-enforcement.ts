/**
 * REALITY FIRST — Permanent Demo Identity & Server-Side Boundary Constants.
 *
 * DESIGN PRINCIPLE:
 * There is intentionally NO casual environment variable switch to disable the
 * DEMO watermark, Reality Ribbon, or safety warnings. Moving to any live
 * clinical deployment must happen through an explicit, reviewed release branch
 * after all release blockers, clinical validations, security assessments, and
 * legal approvals are completed.
 */

export const REALITY_FRAMEWORK_NAME = "REALITY FIRST";
export const APP_BRAND_NAME = "HospitalOS — DEMO";
export const APP_SHORT_BRAND = "HospitalOS";
export const APP_VERSION = "0.1.0-demo";
export const REALITY_REGISTRY_VERSION = "1.0.0";
export const REALITY_LAST_REVIEWED = "2026-12-24";

export const WATERMARK_TEXT = "DEMO · SYNTHETIC DATA ONLY · NOT FOR CLINICAL USE";
export const RIBBON_TEXT =
  "DEMO PROTOTYPE | SYNTHETIC DATA ONLY | NOT VALIDATED FOR PRODUCTION";

export const NON_AFFILIATION_NOTICE =
  "Independent software prototype. Not affiliated with, endorsed by, or certified by HIMSS or any other healthcare accreditation organization.";

export const PLACEHOLDER_CONTACT_EMAIL = "configure-before-public-launch@example.invalid";

export const DEMO_ACK_STATEMENT =
  "I understand that this is an unvalidated software demonstration. I will use synthetic data only and will not rely on its outputs for actual medical, financial, emergency or legal decisions.";

export const PROTOTYPE_MODE_HEADER = "X-Prototype-Mode";
export const PROTOTYPE_MODE_HEADER_VALUE =
  "REALITY-FIRST-DEMO; not-for-clinical-use=true; brand=HospitalOS-DEMO";
export const AUDIT_LEGAL_NOTICE_HEADER = "X-Audit-Legal-Notice";
export const AUDIT_LEGAL_NOTICE_VALUE =
  "Demonstration tamper-evident export; not court-certified electronic evidence without independent BSA 2023 Section 63 verification.";

export const DEMO_WATERMARK_ENFORCED = true as const;

export function isDemoRuntimeEnforced(): true {
  return DEMO_WATERMARK_ENFORCED;
}

/**
 * Returns true when outbound external integrations (real SMS, WhatsApp, email)
 * must be blocked at the server boundary on demo or Preview hosts.
 * Blocks automatically when:
 *  - `DEMO_BLOCK_EXTERNAL_INTEGRATIONS === "true"`,
 *  - `DEMO_MODE === "true"`, or
 *  - `VERCEL_ENV === "preview"` (unless explicitly overridden by
 *    `ALLOW_LIVE_EXTERNAL_IN_PREVIEW === "true"`).
 */
export function isDemoExternalDispatchBlocked(): boolean {
  if (process.env.ALLOW_LIVE_EXTERNAL_IN_PREVIEW === "true") {
    return false;
  }
  return (
    process.env.DEMO_BLOCK_EXTERNAL_INTEGRATIONS === "true" ||
    process.env.DEMO_MODE === "true" ||
    process.env.VERCEL_ENV === "preview"
  );
}
