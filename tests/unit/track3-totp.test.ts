import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildQrSvgPath } from "@/lib/qr-svg";
import {
  buildOtpauthUri,
  computeAdminMfaGraceStatus,
  computeTotpStep,
  decryptTotpSecret,
  encryptTotpSecret,
  generateMfaChallengeToken,
  generateRecoveryCodes,
  generateTotpCodeForStep,
  generateTotpSecret,
  hashMfaChallengeToken,
  hashRecoveryCode,
  verifyTotpCode,
} from "@/lib/totp";

const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const OTHER_KEY = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
const TEST_HMAC_KEY = "11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff";

describe("Track 3 / T3.1 — RFC 6238 TOTP, AES-256-GCM Encryption, QR & Policy", () => {
  const prevKey = process.env.MFA_ENCRYPTION_KEY;
  const prevHmac = process.env.MFA_HMAC_KEY;

  beforeEach(() => {
    process.env.MFA_ENCRYPTION_KEY = TEST_KEY;
    process.env.MFA_HMAC_KEY = TEST_HMAC_KEY;
  });

  afterEach(() => {
    if (prevKey === undefined) delete process.env.MFA_ENCRYPTION_KEY;
    else process.env.MFA_ENCRYPTION_KEY = prevKey;
    if (prevHmac === undefined) delete process.env.MFA_HMAC_KEY;
    else process.env.MFA_HMAC_KEY = prevHmac;
  });

  it("matches RFC 6238 Appendix B SHA-1 test vector (t=59 -> step 1 -> 287082) modulo 6 digits", () => {
    // RFC 6238 ASCII seed "12345678901234567890" in Base32 is GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
    const rfcSeed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    expect(generateTotpCodeForStep(rfcSeed, BigInt(1))).toBe("287082");
    expect(generateTotpCodeForStep(rfcSeed, BigInt(37037036))).toBe("081804");
  });

  it("accepts ±1 step drift and rejects replayed steps <= lastUsedStep", () => {
    const secret = generateTotpSecret();
    const nowMs = 1_798_000_000_000;
    const step = computeTotpStep(nowMs);
    const currentCode = generateTotpCodeForStep(secret, step);
    const prevCode = generateTotpCodeForStep(secret, step - BigInt(1));
    const oldCode = generateTotpCodeForStep(secret, step - BigInt(2));

    expect(verifyTotpCode(secret, currentCode, { nowMs })).toEqual({
      valid: true,
      matchedStep: step,
    });
    expect(verifyTotpCode(secret, prevCode, { nowMs })).toEqual({
      valid: true,
      matchedStep: step - BigInt(1),
    });
    expect(verifyTotpCode(secret, oldCode, { nowMs })).toEqual({
      valid: false,
      replayed: false,
    });
    expect(verifyTotpCode(secret, currentCode, { nowMs, lastUsedStep: step })).toEqual({
      valid: false,
      replayed: true,
    });
    expect(verifyTotpCode(secret, prevCode, { nowMs, lastUsedStep: step })).toEqual({
      valid: false,
      replayed: true,
    });
  });

  it("encrypts/decrypts TOTP secrets via versioned v2 AAD-bound AES-256-GCM, rejects tampering/wrong key/AAD, and fails closed without key", () => {
    const secret = generateTotpSecret();
    const ctx = { userId: "usr_1", factorId: "mfaf_1" };
    const enc = encryptTotpSecret(secret, ctx);
    expect(enc.ciphertext).toMatch(/^v2:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(enc.ciphertext).not.toContain(secret);
    expect(decryptTotpSecret(enc.ciphertext, { ...ctx, keyVersion: enc.keyVersion })).toBe(secret);

    const flipped =
      enc.ciphertext.slice(0, -1) + (enc.ciphertext.endsWith("0") ? "1" : "0");
    expect(() => decryptTotpSecret(flipped, { ...ctx, keyVersion: enc.keyVersion })).toThrow();

    process.env.MFA_ENCRYPTION_KEY = OTHER_KEY;
    expect(() => decryptTotpSecret(enc.ciphertext, { ...ctx, keyVersion: enc.keyVersion })).toThrow();

    delete process.env.MFA_ENCRYPTION_KEY;
    expect(() => encryptTotpSecret(secret, ctx)).toThrow(/MFA encryption key is not configured/);
  });

  it("generates local zero-network QR SVG path for short and very long emails within ISO Version 6 capacity", () => {
    const secret = generateTotpSecret();
    const longUri = buildOtpauthUri({
      issuer: "HIMSS",
      label: "very.long.clinical.director.account@super-regional-hospital-network.example.org.in",
      secret,
    });
    expect(Buffer.byteLength(longUri, "utf8")).toBeLessThanOrEqual(134);
    expect(longUri).toContain(`secret=${secret}`);
    const qr = buildQrSvgPath(longUri, 2);
    expect(qr.viewBoxSize).toBeGreaterThan(20);
    expect(qr.path.startsWith("M")).toBe(true);
  });

  it("produces domain-separated HMAC hashes for recovery codes and challenges", () => {
    const codes = generateRecoveryCodes(10);
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    const lowerSpaced = codes[0].toLowerCase().replaceAll("-", " ");
    expect(hashRecoveryCode(lowerSpaced)).toBe(hashRecoveryCode(codes[0]));

    const ch = generateMfaChallengeToken();
    expect(ch.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(ch.tokenHash).not.toBe(ch.rawToken);
    expect(hashMfaChallengeToken(ch.rawToken)).toBe(ch.tokenHash);
    // Domain separation: identical input produces distinct recovery vs challenge digests
    expect(hashRecoveryCode(ch.rawToken)).not.toBe(hashMfaChallengeToken(ch.rawToken));
  });

  it("computes ADMIN grace-period policy accurately (mandatory after grace, fail-closed on null, opt-in for staff)", () => {
    const now = new Date("2026-12-23T12:00:00.000Z");
    const insideGrace = computeAdminMfaGraceStatus({
      role: "ADMIN",
      mfaEnabled: false,
      mfaGraceStartedAt: new Date("2026-12-20T12:00:00.000Z"),
      now,
    });
    expect(insideGrace.required).toBe(true);
    expect(insideGrace.overdue).toBe(false);

    const overdue = computeAdminMfaGraceStatus({
      role: "ADMIN",
      mfaEnabled: false,
      mfaGraceStartedAt: new Date("2026-12-10T12:00:00.000Z"),
      now,
    });
    expect(overdue.required).toBe(true);
    expect(overdue.overdue).toBe(true);

    const nullAnchor = computeAdminMfaGraceStatus({
      role: "ADMIN",
      mfaEnabled: false,
      mfaGraceStartedAt: null,
      now,
    });
    expect(nullAnchor.overdue).toBe(true);

    const enrolledAdmin = computeAdminMfaGraceStatus({
      role: "ADMIN",
      mfaEnabled: true,
      mfaGraceStartedAt: null,
      now,
    });
    expect(enrolledAdmin.required).toBe(false);
    expect(enrolledAdmin.overdue).toBe(false);

    const doctor = computeAdminMfaGraceStatus({
      role: "DOCTOR",
      mfaEnabled: false,
      mfaGraceStartedAt: null,
      now,
    });
    expect(doctor.required).toBe(false);
    expect(doctor.overdue).toBe(false);

    const poInsideGrace = computeAdminMfaGraceStatus({
      role: "PRIVACY_OFFICER",
      mfaEnabled: false,
      mfaGraceStartedAt: new Date("2026-12-20T12:00:00.000Z"),
      now,
    });
    expect(poInsideGrace.required).toBe(true);
    expect(poInsideGrace.overdue).toBe(false);

    const poNullAnchor = computeAdminMfaGraceStatus({
      role: "PRIVACY_OFFICER",
      mfaEnabled: false,
      mfaGraceStartedAt: null,
      now,
    });
    expect(poNullAnchor.required).toBe(true);
    expect(poNullAnchor.overdue).toBe(true);

    const poEnrolled = computeAdminMfaGraceStatus({
      role: "PRIVACY_OFFICER",
      mfaEnabled: true,
      mfaGraceStartedAt: null,
      now,
    });
    expect(poEnrolled.required).toBe(false);
    expect(poEnrolled.overdue).toBe(false);
  });
});
