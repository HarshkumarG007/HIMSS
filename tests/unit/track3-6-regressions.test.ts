import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPasswordResetUrl,
  type PasswordResetDeliveryProvider,
} from "@/lib/password-reset-delivery";
import { getJwtSecretKey, verifySessionToken, signSessionToken } from "@/lib/session-token";
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  hashRecoveryCode,
} from "@/lib/totp";

const KEY_V1 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const KEY_V2 = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
const HMAC_KEY = "11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff";

describe("Track 3.6 — Independent Review Regression Suite (F-02, F-05, F-06, F-10)", () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    process.env.MFA_ENCRYPTION_KEY = KEY_V1;
    process.env.MFA_HMAC_KEY = HMAC_KEY;
    delete process.env.MFA_ENCRYPTION_KEYS;
    delete process.env.MFA_HMAC_KEY_PREVIOUS;
  });

  afterEach(() => {
    process.env = { ...envBackup };
    vi.restoreAllMocks();
  });

  it("F-05: writes v2 AAD-bound ciphertext, rejects cross-user/factor transplant, separates HMAC key, and supports v1->v2 keyring rotation", () => {
    const secret = generateTotpSecret();
    process.env.MFA_ENCRYPTION_KEYS = `2:${KEY_V2},1:${KEY_V1}`;

    const enc = encryptTotpSecret(secret, { userId: "usr_a", factorId: "mfaf_a" });
    expect(enc.keyVersion).toBe(2);
    expect(enc.ciphertext).toMatch(/^v2:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);

    // Decrypts cleanly with matching AAD & keyring
    expect(
      decryptTotpSecret(enc.ciphertext, { userId: "usr_a", factorId: "mfaf_a", keyVersion: 2 })
    ).toBe(secret);

    // Rejects cross-user transplant (wrong userId AAD)
    expect(() =>
      decryptTotpSecret(enc.ciphertext, { userId: "usr_b", factorId: "mfaf_a", keyVersion: 2 })
    ).toThrow();

    // Rejects cross-factor transplant (wrong factorId AAD)
    expect(() =>
      decryptTotpSecret(enc.ciphertext, { userId: "usr_a", factorId: "mfaf_b", keyVersion: 2 })
    ).toThrow();

    // Rejects wrong keyVersion AAD
    expect(() =>
      decryptTotpSecret(enc.ciphertext, { userId: "usr_a", factorId: "mfaf_a", keyVersion: 1 })
    ).toThrow();

    // Fails closed without dedicated MFA_HMAC_KEY (never silently falls back to MFA_ENCRYPTION_KEY)
    delete process.env.MFA_HMAC_KEY;
    expect(() => hashRecoveryCode("ABCD-EFGH-JKLM")).toThrow(/MFA_HMAC_KEY/i);
  });

  it("F-06: rejects 16-31 char AUTH_SECRET in prod and rejects short PASSWORD_RESET_HMAC_SECRET instead of falling back", async () => {
    const { hashPasswordResetToken } = await import("@/lib/password-reset-delivery");
    Object.assign(process.env, { NODE_ENV: "production" });
    process.env.AUTH_SECRET = "too-short-24-char-secret";
    expect(() => getJwtSecretKey()).toThrow(/32/);

    process.env.AUTH_SECRET = "valid-auth-secret-with-at-least-32-characters";
    process.env.PASSWORD_RESET_HMAC_SECRET = "too-short-24-char-secret";
    expect(() => hashPasswordResetToken("tok_abc_12345")).toThrow(/32/);
  });

  it("F-02 / F-10.10: assertPasswordResetDeliveryReady validates APP_ORIGIN up front and rejects http:// in prod", async () => {
    const { assertPasswordResetDeliveryReady } = await import("@/lib/password-reset-delivery");
    Object.assign(process.env, { NODE_ENV: "production" });
    process.env.ALLOW_DEMO_PASSWORD_RESET = "true";
    delete process.env.COOKIE_SECURE;
    delete process.env.APP_ORIGIN;
    expect(() => assertPasswordResetDeliveryReady()).toThrow(/APP_ORIGIN/i);

    process.env.APP_ORIGIN = "http://portal.hospital.org";
    expect(() => assertPasswordResetDeliveryReady()).toThrow(/https/i);

    process.env.APP_ORIGIN = "https://portal.hospital.org";
    const provider: PasswordResetDeliveryProvider = assertPasswordResetDeliveryReady();
    expect(provider.name).toBe("DEMO_NOOP");
    expect(buildPasswordResetUrl("abc", "https://evil.test")).toBe(
      "https://portal.hospital.org/reset-password?token=abc"
    );

    // Loopback http permitted strictly with COOKIE_SECURE=false for local E2E
    process.env.APP_ORIGIN = "http://127.0.0.1:3100";
    process.env.COOKIE_SECURE = "false";
    expect(assertPasswordResetDeliveryReady().name).toBe("DEMO_NOOP");
  });

  it("F-10.7: verifySessionToken rejects non-integer JWT ver claim", async () => {
    process.env.AUTH_SECRET = "valid-auth-secret-with-at-least-32-characters";
    const tok = await signSessionToken({
      sub: "usr_1",
      role: "DOCTOR",
      name: "Dr",
      ver: 1.5,
      orgId: "org_1",
      facId: "fac_1",
    });
    expect(await verifySessionToken(tok)).toBeNull();
  });

  it("F-05 / R-03: validates MFA_HMAC_KEY_PREVIOUS rotation, malformed/duplicate keyring, and strict v1 key version", async () => {
    const { hashRecoveryCodeCandidates } = await import("@/lib/totp");
    process.env.MFA_HMAC_KEY_PREVIOUS = "223344556677889900aabbccddeeff11223344556677889900aabbccddeeff11";
    const candidates = hashRecoveryCodeCandidates("ABCD-EFGH-JKLM");
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).not.toBe(candidates[1]);

    process.env.MFA_HMAC_KEY_PREVIOUS = "not-64-hex";
    expect(() => hashRecoveryCodeCandidates("ABCD-EFGH-JKLM")).toThrow(/MFA_HMAC_KEY_PREVIOUS/i);
    delete process.env.MFA_HMAC_KEY_PREVIOUS;

    // Malformed & duplicate MFA_ENCRYPTION_KEYS rejected
    process.env.MFA_ENCRYPTION_KEYS = `1:${KEY_V1},1:${KEY_V2}`;
    expect(() => encryptTotpSecret(generateTotpSecret(), { userId: "u", factorId: "f" })).toThrow(/Duplicate/);
    process.env.MFA_ENCRYPTION_KEYS = `bad:${KEY_V1}`;
    expect(() => encryptTotpSecret(generateTotpSecret(), { userId: "u", factorId: "f" })).toThrow(/invalid version/i);
    process.env.MFA_ENCRYPTION_KEYS = `2:${KEY_V2},1:${KEY_V1}`;
    process.env.MFA_ACTIVE_KEY_VERSION = "9";
    expect(() => encryptTotpSecret(generateTotpSecret(), { userId: "u", factorId: "f" })).toThrow(/MFA_ACTIVE_KEY_VERSION/);
    delete process.env.MFA_ACTIVE_KEY_VERSION;

    // Strict v1 keyVersion (no silent fallback to key 1 when keyVersion=2)
    const { createCipheriv, randomBytes } = await import("node:crypto");
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", Buffer.from(KEY_V1, "hex"), iv);
    const enc = Buffer.concat([c.update("JBSWY3DPEHPK3PXP", "utf8"), c.final()]);
    const legacyV1 = `v1:${iv.toString("hex")}:${c.getAuthTag().toString("hex")}:${enc.toString("hex")}`;
    expect(() => decryptTotpSecret(legacyV1, { userId: "u", factorId: "f", keyVersion: 9 })).toThrow(/not present in keyring/i);
  });

  it("F-02: ResendPasswordResetProvider passes AbortSignal timeout and rejects non-2xx responses", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("upstream error", { status: 500 })
    );
    process.env.RESEND_API_KEY = "re_test_key_placeholder";
    process.env.PASSWORD_RESET_FROM_EMAIL = "no-reply@hospital.org";
    process.env.APP_ORIGIN = "https://portal.hospital.org";
    const { getPasswordResetDeliveryProvider } = await import("@/lib/password-reset-delivery");
    const provider = getPasswordResetDeliveryProvider();
    expect(provider.name).toBe("RESEND_EMAIL");
    await expect(
      provider.sendResetLink({
        toEmail: "dr@hospital.org",
        recipientName: "Dr",
        resetUrl: "https://portal.hospital.org/reset-password?token=abc",
        expiresAt: new Date(Date.now() + 900_000),
      })
    ).rejects.toThrow(/dispatch password reset/i);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const init = fetchSpy.mock.calls[0][1] as RequestInit;
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
