import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { serviceUnavailable } from "./errors";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RECOVERY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // unambiguous (no 0/O/1/I)
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const HEX_KEY_RE = /^[0-9a-fA-F]{64}$/;
const ENCRYPTED_PAYLOAD_RE = /^v1:([0-9a-f]{24}):([0-9a-f]{32}):([0-9a-f]+)$/;

export const DEFAULT_ADMIN_MFA_GRACE_DAYS = 7;

function getMfaMasterKey(): Buffer {
  const raw = process.env.MFA_ENCRYPTION_KEY?.trim();
  if (!raw || !HEX_KEY_RE.test(raw)) {
    throw serviceUnavailable(
      "MFA encryption key is not configured (expected 64-char hex MFA_ENCRYPTION_KEY)",
      "MFA_KEY_NOT_CONFIGURED"
    );
  }
  return Buffer.from(raw, "hex");
}

function deriveMfaSubkey(domain: string): Buffer {
  return createHmac("sha256", getMfaMasterKey()).update(domain, "utf8").digest();
}

export function base32Encode(input: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of input) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const normalized = input.toUpperCase().replace(/[\s=-]+/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of normalized) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error("Invalid Base32 character in TOTP secret");
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Generates a 160-bit CSPRNG TOTP secret encoded in unpadded RFC 4648 Base32 (32 chars). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** Encrypts a Base32 TOTP secret using AES-256-GCM with a random 96-bit IV and versioned envelope. */
export function encryptTotpSecret(base32Secret: string): { ciphertext: string; keyVersion: number } {
  const key = getMfaMasterKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(base32Secret, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: `v1:${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`,
    keyVersion: 1,
  };
}

/** Decrypts a versioned AES-256-GCM TOTP secret envelope; throws on tampering or wrong key. */
export function decryptTotpSecret(payload: string): string {
  const match = ENCRYPTED_PAYLOAD_RE.exec(payload);
  if (!match) {
    throw new Error("Malformed encrypted MFA secret envelope");
  }
  const key = getMfaMasterKey();
  const iv = Buffer.from(match[1], "hex");
  const authTag = Buffer.from(match[2], "hex");
  const ciphertext = Buffer.from(match[3], "hex");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString("utf8");
}

export function computeTotpStep(nowMs = Date.now(), periodSeconds = TOTP_PERIOD_SECONDS): bigint {
  return BigInt(Math.floor(nowMs / 1000 / periodSeconds));
}

/** RFC 6238 / RFC 4226 HMAC-SHA1 dynamic-truncation 6-digit TOTP generator. */
export function generateTotpCodeForStep(base32Secret: string, step: bigint): string {
  const secretBytes = base32Decode(base32Secret);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(step);
  const digest = createHmac("sha1", secretBytes).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  const otp = binary % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, "0");
}

export type TotpVerificationResult =
  | { valid: true; matchedStep: bigint }
  | { valid: false; replayed: boolean };

/**
 * Verifies a 6-digit TOTP code across `±windowSteps` using constant-time equality
 * and enforces monotonic `lastUsedStep` replay protection.
 */
export function verifyTotpCode(
  base32Secret: string,
  candidateCode: string,
  options?: { nowMs?: number; windowSteps?: number; lastUsedStep?: bigint | null }
): TotpVerificationResult {
  const clean = candidateCode.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) {
    return { valid: false, replayed: false };
  }
  const nowStep = computeTotpStep(options?.nowMs ?? Date.now());
  const windowSteps = options?.windowSteps ?? 1;
  const lastUsedStep = options?.lastUsedStep ?? null;
  const candidateBuf = Buffer.from(clean, "utf8");

  let matchedStep: bigint | null = null;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const step = nowStep + BigInt(delta);
    if (step < BigInt(0)) continue;
    const expected = generateTotpCodeForStep(base32Secret, step);
    const expectedBuf = Buffer.from(expected, "utf8");
    if (expectedBuf.length === candidateBuf.length && timingSafeEqual(expectedBuf, candidateBuf)) {
      matchedStep = step;
    }
  }

  if (matchedStep === null) {
    return { valid: false, replayed: false };
  }
  if (lastUsedStep !== null && matchedStep <= lastUsedStep) {
    return { valid: false, replayed: true };
  }
  return { valid: true, matchedStep };
}

/**
 * Builds an `otpauth://totp/...` URI guaranteed to fit inside ISO/IEC 18004 Version 6 ECC-L
 * (<= 134 UTF-8 bytes) for local zero-network QR rendering via `buildQrSvgPath`.
 */
export function buildOtpauthUri(params: {
  issuer?: string;
  label: string;
  secret: string;
}): string {
  const issuer = (params.issuer ?? "HIMSS").trim().slice(0, 16);
  const query = `?secret=${params.secret}&issuer=${encodeURIComponent(issuer)}`;
  const prefix = `otpauth://totp/${encodeURIComponent(issuer)}:`;
  const maxLabelBytes = Math.max(4, 132 - Buffer.byteLength(prefix + query, "utf8"));
  let label = params.label.trim().toLowerCase();
  while (Buffer.byteLength(encodeURIComponent(label), "utf8") > maxLabelBytes && label.length > 4) {
    label = label.slice(0, label.length - 1);
  }
  return `${prefix}${encodeURIComponent(label)}${query}`;
}

export function generateRecoveryCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(12);
    let chars = "";
    for (let j = 0; j < 12; j++) {
      chars += RECOVERY_ALPHABET[bytes[j] % RECOVERY_ALPHABET.length];
    }
    codes.push(`${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`);
  }
  return codes;
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]+/g, "");
}

export function hashRecoveryCode(raw: string): string {
  const key = deriveMfaSubkey("himss:mfa-recovery-hmac:v1");
  return createHmac("sha256", key)
    .update(`recovery:${normalizeRecoveryCode(raw)}`, "utf8")
    .digest("hex");
}

export function generateMfaChallengeToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(32).toString("base64url");
  return { rawToken, tokenHash: hashMfaChallengeToken(rawToken) };
}

export function hashMfaChallengeToken(rawToken: string): string {
  const key = deriveMfaSubkey("himss:mfa-challenge-hmac:v1");
  return createHmac("sha256", key)
    .update(`challenge:${rawToken.trim()}`, "utf8")
    .digest("hex");
}

export function fingerprintMfaKey(): string {
  return createHash("sha256").update(getMfaMasterKey()).digest("hex").slice(0, 12);
}

export function getAdminMfaGraceDays(): number {
  const raw = process.env.MFA_ADMIN_GRACE_DAYS?.trim();
  if (!raw) return DEFAULT_ADMIN_MFA_GRACE_DAYS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 90) {
    return DEFAULT_ADMIN_MFA_GRACE_DAYS;
  }
  return parsed;
}

export function computeAdminMfaGraceStatus(params: {
  role: string;
  mfaEnabled: boolean;
  mfaGraceStartedAt: Date | null;
  now?: Date;
}): { required: boolean; graceExpiresAt: Date | null; overdue: boolean } {
  if (params.role !== "ADMIN" || params.mfaEnabled) {
    return { required: false, graceExpiresAt: null, overdue: false };
  }
  const now = params.now ?? new Date();
  const graceDays = getAdminMfaGraceDays();
  if (!params.mfaGraceStartedAt) {
    // Missing grace anchor on an ADMIN without MFA fails closed (requires immediate enrollment).
    return { required: true, graceExpiresAt: now, overdue: true };
  }
  const expiresAt = new Date(
    params.mfaGraceStartedAt.getTime() + graceDays * 24 * 60 * 60 * 1000
  );
  return {
    required: true,
    graceExpiresAt: expiresAt,
    overdue: now.getTime() >= expiresAt.getTime(),
  };
}
