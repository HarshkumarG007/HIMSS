import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

let warnedDerivedSecret = false;

function resolveHmacKey(purpose: "phone" | "otp"): Buffer {
  const dedicated =
    purpose === "phone"
      ? process.env.PHONE_HASH_SECRET
      : process.env.OTP_HASH_SECRET || process.env.PHONE_HASH_SECRET;

  if (dedicated && dedicated.trim().length >= 16) {
    return Buffer.from(dedicated.trim(), "utf8");
  }

  const authSecret = process.env.AUTH_SECRET;
  if (authSecret && authSecret.trim().length >= 16) {
    if (process.env.NODE_ENV === "production" && !warnedDerivedSecret) {
      warnedDerivedSecret = true;
      console.warn(
        "[AUTH_CONFIG] Dedicated PHONE_HASH_SECRET / OTP_HASH_SECRET not set; using domain-separated AUTH_SECRET derivation."
      );
    }
    return createHmac("sha256", authSecret.trim())
      .update(`himss-hmac-key-v1:${purpose}`, "utf8")
      .digest();
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      `Missing ${purpose === "phone" ? "PHONE_HASH_SECRET" : "OTP_HASH_SECRET"} (or AUTH_SECRET >= 16 chars) in production`
    );
  }

  return createHmac("sha256", "hims-local-dev-only-secret-change-me")
    .update(`himss-dev-hmac-v1:${purpose}`, "utf8")
    .digest();
}

export type PhoneHashDomain = "otp_phone" | "guest_ref" | "audit_dup_phone" | "audit_consent_phone";

const PHONE_DOMAIN_PREFIX: Record<PhoneHashDomain, string> = {
  // Keeps `otp_phone` prefix identical to pre-E1 `OtpChallenge` / `NotificationConsent` hashes
  otp_phone: "phone",
  guest_ref: "guest-ref",
  audit_dup_phone: "audit-dup-phone",
  audit_consent_phone: "audit-consent-phone",
};

/**
 * Keyed, domain-separated HMAC-SHA256 hash of a canonical normalized phone number.
 * Eliminates rainbow-table reversal against 10-digit Indian mobile numbers and
 * prevents cross-table hash correlation across OTP, booking-cap, and audit logs.
 */
export function hashPhoneHmac(
  canonicalPhone: string,
  domain: PhoneHashDomain = "otp_phone"
): string {
  return createHmac("sha256", resolveHmacKey("phone"))
    .update(`${PHONE_DOMAIN_PREFIX[domain]}:${canonicalPhone.trim()}`, "utf8")
    .digest("hex");
}

/** Generates a CSPRNG 6-digit numeric OTP code (000000..999999). */
export function generateNumericOtpCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/**
 * Computes an HMAC-SHA256 digest bound strictly to:
 *  - challengeId
 *  - phoneHash
 *  - purpose (`GUEST_BOOKING` | `STAFF_MFA` | `PASSWORD_RESET`)
 *  - subjectUserId (null for anonymous guests)
 *  - otp code
 */
export function computeOtpCodeHash(params: {
  challengeId: string;
  phoneHash: string;
  purpose: string;
  subjectUserId: string | null;
  code: string;
}): string {
  const preimage = [
    "HIMSS-OTP-v1",
    params.challengeId,
    params.phoneHash,
    params.purpose,
    params.subjectUserId ?? "anon",
    params.code.trim(),
  ].join("|");
  return createHmac("sha256", resolveHmacKey("otp"))
    .update(preimage, "utf8")
    .digest("hex");
}

export function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

export function maskPhoneNumber(canonicalPhone: string): string {
  const clean = canonicalPhone.trim();
  const tail = clean.slice(-4);
  return `***${tail}`;
}
