import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { serviceUnavailable } from "./errors";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RECOVERY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // unambiguous (no 0/O/1/I)
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const HEX_KEY_RE = /^[0-9a-fA-F]{64}$/;
const ENCRYPTED_V1_RE = /^v1:([0-9a-f]{24}):([0-9a-f]{32}):([0-9a-f]+)$/;
const ENCRYPTED_V2_RE = /^v2:([0-9a-f]{24}):([0-9a-f]{32}):([0-9a-f]+)$/;

const MFA_AES_HKDF_SALT = Buffer.from("himss-mfa-aes-salt-v2", "utf8");
const MFA_HMAC_HKDF_SALT = Buffer.from("himss-mfa-hmac-salt-v1", "utf8");

export const DEFAULT_ADMIN_MFA_GRACE_DAYS = 7;
export const MFA_REQUIRED_ROLES: ReadonlySet<string> = new Set([
  "ADMIN",
  "PRIVACY_OFFICER",
]);

export function isMfaRequiredRole(role: string): boolean {
  return MFA_REQUIRED_ROLES.has(role);
}

export interface TotpAadContext {
  userId: string;
  factorId: string;
  keyVersion?: number;
}

interface ParsedKeyring {
  activeVersion: number;
  keys: Map<number, Buffer>;
}

/**
 * Resolves the MFA encryption keyring (F-05).
 * - If `MFA_ENCRYPTION_KEYS` is set (format `"2:<64-hex>,1:<64-hex>"`), parses strictly,
 *   rejects malformed/duplicate entries, and selects the highest version (or `MFA_ACTIVE_KEY_VERSION`).
 * - Otherwise falls back cleanly to single-key `MFA_ENCRYPTION_KEY` as version `1`.
 * - Never falls back silently to an insecure/hardcoded key.
 */
function loadMfaEncryptionKeyring(): ParsedKeyring {
  const multiRaw = process.env.MFA_ENCRYPTION_KEYS?.trim();
  const keys = new Map<number, Buffer>();

  if (multiRaw) {
    for (const entry of multiRaw.split(",")) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      const sepIdx = trimmed.indexOf(":");
      if (sepIdx <= 0) {
        throw serviceUnavailable(
          "MFA_ENCRYPTION_KEYS entries must follow '<version>:<64-hex-key>' format",
          "MFA_KEY_NOT_CONFIGURED"
        );
      }
      const verStr = trimmed.slice(0, sepIdx).trim();
      const hex = trimmed.slice(sepIdx + 1).trim();
      if (!/^[1-9]\d{0,5}$/.test(verStr) || !HEX_KEY_RE.test(hex)) {
        throw serviceUnavailable(
          "MFA_ENCRYPTION_KEYS contains an invalid version or non-64-hex key",
          "MFA_KEY_NOT_CONFIGURED"
        );
      }
      const version = Number.parseInt(verStr, 10);
      if (keys.has(version)) {
        throw serviceUnavailable(
          `Duplicate key version ${version} in MFA_ENCRYPTION_KEYS`,
          "MFA_KEY_NOT_CONFIGURED"
        );
      }
      keys.set(version, Buffer.from(hex, "hex"));
    }
    if (keys.size === 0) {
      throw serviceUnavailable(
        "MFA encryption key is not configured (expected MFA_ENCRYPTION_KEYS or 64-char hex MFA_ENCRYPTION_KEY)",
        "MFA_KEY_NOT_CONFIGURED"
      );
    }
    const explicitActive = process.env.MFA_ACTIVE_KEY_VERSION?.trim();
    if (explicitActive) {
      const parsedActive = Number.parseInt(explicitActive, 10);
      if (!/^[1-9]\d{0,5}$/.test(explicitActive) || !keys.has(parsedActive)) {
        throw serviceUnavailable(
          "MFA_ACTIVE_KEY_VERSION does not match a configured key version",
          "MFA_KEY_NOT_CONFIGURED"
        );
      }
      return { activeVersion: parsedActive, keys };
    }
    return { activeVersion: Math.max(...keys.keys()), keys };
  }

  const raw = process.env.MFA_ENCRYPTION_KEY?.trim();
  if (!raw || !HEX_KEY_RE.test(raw)) {
    throw serviceUnavailable(
      "MFA encryption key is not configured (expected 64-char hex MFA_ENCRYPTION_KEY)",
      "MFA_KEY_NOT_CONFIGURED"
    );
  }
  keys.set(1, Buffer.from(raw, "hex"));
  return { activeVersion: 1, keys };
}

function deriveV2AesKey(masterKey: Buffer, keyVersion: number): Buffer {
  const info = Buffer.from(`himss:totp-aes-256-gcm:v2:${keyVersion}`, "utf8");
  return Buffer.from(hkdfSync("sha256", masterKey, MFA_AES_HKDF_SALT, info, 32));
}

function buildV2Aad(userId: string, factorId: string, keyVersion: number): Buffer {
  if (!userId || !factorId) {
    throw new Error("userId and factorId are required for v2 MFA ciphertext AAD");
  }
  return Buffer.from(`v2|${keyVersion}|${userId}|${factorId}`, "utf8");
}

function loadMfaHmacKey(envName: "MFA_HMAC_KEY" | "MFA_HMAC_KEY_PREVIOUS"): Buffer | null {
  const raw = process.env[envName]?.trim();
  if (!raw) {
    if (envName === "MFA_HMAC_KEY") {
      throw serviceUnavailable(
        "Dedicated MFA_HMAC_KEY is not configured (expected 64-char hex key; never falls back to MFA_ENCRYPTION_KEY)",
        "MFA_HMAC_KEY_NOT_CONFIGURED"
      );
    }
    return null;
  }
  if (!HEX_KEY_RE.test(raw)) {
    throw serviceUnavailable(
      `${envName} must be a 64-char hex (256-bit) key`,
      "MFA_HMAC_KEY_NOT_CONFIGURED"
    );
  }
  return Buffer.from(raw, "hex");
}

function deriveMfaHmacSubkey(domain: string, baseKey: Buffer): Buffer {
  return Buffer.from(
    hkdfSync("sha256", baseKey, MFA_HMAC_HKDF_SALT, Buffer.from(domain, "utf8"), 32)
  );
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

/**
 * Encrypts a Base32 TOTP secret using the `v2` AES-256-GCM envelope with:
 * - HKDF-SHA256 derived per-version encryption key (separated from HMAC key material)
 * - Random 96-bit IV
 * - Authenticated Additional Data (AAD) binding `v2|keyVersion|userId|factorId`
 */
export function encryptTotpSecret(
  base32Secret: string,
  context: { userId: string; factorId: string }
): { ciphertext: string; keyVersion: number } {
  const keyring = loadMfaEncryptionKeyring();
  const keyVersion = keyring.activeVersion;
  const masterKey = keyring.keys.get(keyVersion)!;
  const aesKey = deriveV2AesKey(masterKey, keyVersion);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aesKey, iv);
  cipher.setAAD(buildV2Aad(context.userId, context.factorId, keyVersion));
  const encrypted = Buffer.concat([cipher.update(base32Secret, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: `v2:${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`,
    keyVersion,
  };
}

/**
 * Decrypts versioned AES-256-GCM TOTP envelopes:
 * - `v2:` uses HKDF-derived key for `context.keyVersion` + mandatory AAD verification (`userId`, `factorId`, `keyVersion`).
 * - `v1:` remains strictly read-compatible for legacy pre-Track-3.6 enrolled factors (no AAD, raw master key).
 * Never silently retries with a different key or ignores AAD failures.
 */
export function decryptTotpSecret(payload: string, context: TotpAadContext): string {
  const keyring = loadMfaEncryptionKeyring();
  const keyVersion = context.keyVersion ?? 1;

  const v2Match = ENCRYPTED_V2_RE.exec(payload);
  if (v2Match) {
    const masterKey = keyring.keys.get(keyVersion);
    if (!masterKey) {
      throw serviceUnavailable(
        `MFA encryption key version ${keyVersion} is not present in keyring`,
        "MFA_KEY_VERSION_MISSING"
      );
    }
    const aesKey = deriveV2AesKey(masterKey, keyVersion);
    const iv = Buffer.from(v2Match[1], "hex");
    const authTag = Buffer.from(v2Match[2], "hex");
    const ciphertext = Buffer.from(v2Match[3], "hex");
    const decipher = createDecipheriv("aes-256-gcm", aesKey, iv);
    decipher.setAAD(buildV2Aad(context.userId, context.factorId, keyVersion));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  }

  const v1Match = ENCRYPTED_V1_RE.exec(payload);
  if (v1Match) {
    const legacyKey = keyring.keys.get(keyVersion);
    if (!legacyKey) {
      throw serviceUnavailable(
        `Legacy MFA key version ${keyVersion} is not present in keyring`,
        "MFA_KEY_VERSION_MISSING"
      );
    }
    const iv = Buffer.from(v1Match[1], "hex");
    const authTag = Buffer.from(v1Match[2], "hex");
    const ciphertext = Buffer.from(v1Match[3], "hex");
    const decipher = createDecipheriv("aes-256-gcm", legacyKey, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  }

  throw new Error("Malformed encrypted MFA secret envelope");
}

export function needsTotpReencryption(payload: string, keyVersion?: number): boolean {
  const keyring = loadMfaEncryptionKeyring();
  if (!ENCRYPTED_V2_RE.test(payload)) return true;
  return (keyVersion ?? 0) !== keyring.activeVersion;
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

function hashWithDomain(domain: string, prefix: string, value: string, baseKey: Buffer): string {
  const key = deriveMfaHmacSubkey(domain, baseKey);
  return createHmac("sha256", key).update(`${prefix}:${value}`, "utf8").digest("hex");
}

export function hashRecoveryCode(raw: string): string {
  const baseKey = loadMfaHmacKey("MFA_HMAC_KEY")!;
  return hashWithDomain("himss:mfa-recovery-hmac:v1", "recovery", normalizeRecoveryCode(raw), baseKey);
}

/** Returns active + optional previous HMAC digest candidates during `MFA_HMAC_KEY` rotation. */
export function hashRecoveryCodeCandidates(raw: string): string[] {
  const normalized = normalizeRecoveryCode(raw);
  const current = hashWithDomain("himss:mfa-recovery-hmac:v1", "recovery", normalized, loadMfaHmacKey("MFA_HMAC_KEY")!);
  const prevKey = loadMfaHmacKey("MFA_HMAC_KEY_PREVIOUS");
  if (!prevKey) return [current];
  const prev = hashWithDomain("himss:mfa-recovery-hmac:v1", "recovery", normalized, prevKey);
  return prev === current ? [current] : [current, prev];
}

export function generateMfaChallengeToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(32).toString("base64url");
  return { rawToken, tokenHash: hashMfaChallengeToken(rawToken) };
}

export function hashMfaChallengeToken(rawToken: string): string {
  const baseKey = loadMfaHmacKey("MFA_HMAC_KEY")!;
  return hashWithDomain("himss:mfa-challenge-hmac:v1", "challenge", rawToken.trim(), baseKey);
}

export function hashMfaChallengeTokenCandidates(rawToken: string): string[] {
  const trimmed = rawToken.trim();
  const current = hashWithDomain("himss:mfa-challenge-hmac:v1", "challenge", trimmed, loadMfaHmacKey("MFA_HMAC_KEY")!);
  const prevKey = loadMfaHmacKey("MFA_HMAC_KEY_PREVIOUS");
  if (!prevKey) return [current];
  const prev = hashWithDomain("himss:mfa-challenge-hmac:v1", "challenge", trimmed, prevKey);
  return prev === current ? [current] : [current, prev];
}

export function fingerprintMfaKey(): string {
  const keyring = loadMfaEncryptionKeyring();
  const active = keyring.keys.get(keyring.activeVersion)!;
  return `v${keyring.activeVersion}:${createHash("sha256").update(active).digest("hex").slice(0, 12)}`;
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
  if (!isMfaRequiredRole(params.role) || params.mfaEnabled) {
    return { required: false, graceExpiresAt: null, overdue: false };
  }
  const now = params.now ?? new Date();
  const graceDays = getAdminMfaGraceDays();
  if (!params.mfaGraceStartedAt) {
    // Missing grace anchor on a mandatory-MFA role (ADMIN / PRIVACY_OFFICER) fails closed.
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
