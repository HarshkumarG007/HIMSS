import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertPasswordResetDeliveryReady,
  buildPasswordResetUrl,
  generatePasswordResetToken,
  getPasswordResetDeliveryProvider,
  hashPasswordResetToken,
} from "@/lib/password-reset-delivery";
import {
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
} from "@/validators/password-reset";

describe("Track 3 / T3.2 — Password Reset Crypto, Prod Fail-Closed Delivery & Validators", () => {
  const envBackup = { ...process.env };

  afterEach(() => {
    process.env = { ...envBackup };
    vi.restoreAllMocks();
  });

  it("generates CSPRNG tokens stored strictly as domain-separated 64-hex HMAC digests", () => {
    process.env.AUTH_SECRET = "unit-test-auth-secret-at-least-32-chars";
    delete process.env.PASSWORD_RESET_HMAC_SECRET;

    const tok = generatePasswordResetToken();
    expect(tok.rawToken.length).toBeGreaterThanOrEqual(40);
    expect(tok.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tok.tokenHash).not.toBe(tok.rawToken);
    expect(hashPasswordResetToken(tok.rawToken)).toBe(tok.tokenHash);
  });

  it("fails closed (503 PASSWORD_RESET_DELIVERY_NOT_CONFIGURED) in production without real provider", () => {
    Object.assign(process.env, { NODE_ENV: "production" });
    delete process.env.RESEND_API_KEY;
    delete process.env.PASSWORD_RESET_FROM_EMAIL;
    delete process.env.ALLOW_DEMO_PASSWORD_RESET;

    expect(getPasswordResetDeliveryProvider().name).toBe("UNCONFIGURED_PROD");
    expect(() => assertPasswordResetDeliveryReady()).toThrow(/not configured for production/i);

    process.env.ALLOW_DEMO_PASSWORD_RESET = "true";
    process.env.APP_ORIGIN = "https://portal.hospital.org";
    expect(getPasswordResetDeliveryProvider().name).toBe("DEMO_NOOP");
  });

  it("builds reset URLs anchored to APP_ORIGIN when configured and fails closed in prod without APP_ORIGIN", () => {
    process.env.APP_ORIGIN = "https://portal.hospital.org";
    const url = buildPasswordResetUrl("abc_token_1234567890", "https://evil.example");
    expect(url).toBe("https://portal.hospital.org/reset-password?token=abc_token_1234567890");

    delete process.env.APP_ORIGIN;
    Object.assign(process.env, { NODE_ENV: "production" });
    expect(() =>
      buildPasswordResetUrl("abc_token_1234567890", "https://evil.example")
    ).toThrow(/APP_ORIGIN/i);
  });

  it("validates strict request and confirm schemas", () => {
    expect(passwordResetRequestSchema.parse({ email: "  Dr.A@HIMS.TEST " })).toEqual({
      email: "dr.a@hims.test",
    });
    expect(() =>
      passwordResetRequestSchema.parse({ email: "dr.a@hims.test", extra: true })
    ).toThrow();
    expect(() =>
      passwordResetConfirmSchema.parse({ token: "short", newPassword: "ValidPassword@1" })
    ).toThrow();
    expect(() =>
      passwordResetConfirmSchema.parse({ token: "x".repeat(32), newPassword: "123" })
    ).toThrow();

    const sql = fs.readFileSync(
      path.join(process.cwd(), "prisma/sql/privilege-separation.sql"),
      "utf8"
    );
    expect(sql).toContain("public.request_password_reset_token(text,text,text,text,timestamp)");
    expect(sql).toContain("public.confirm_password_reset_token(text,text)");
  });
});
