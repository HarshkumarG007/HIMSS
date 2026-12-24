import { afterEach, describe, expect, it, vi } from "vitest";
import { isDemoEmail, isDemoLoginBlockedInProd } from "@/lib/demo-policy";
import { isWithinPasswordByteLimit, MAX_PASSWORD_BYTES } from "@/lib/password";
import { prisma } from "@/lib/prisma";
import { refundLoginEmailReservation } from "@/lib/rate-limit";
import {
  ENUMERATION_FREE_RESET_MESSAGE,
  PASSWORD_RESET_MAX_PER_EMAIL,
  PASSWORD_RESET_MAX_PER_IP_EMAIL,
  requestPasswordReset,
} from "@/services/password-reset-service";
import { createUserSchema, updateUserSchema } from "@/validators/auth";
import { passwordResetConfirmSchema } from "@/validators/password-reset";

describe("Track 3 P3 — Residual Hardening Regression Suite (F-07, F-10.3/.5/.6)", () => {
  const envBackup = { ...process.env };

  afterEach(() => {
    process.env = { ...envBackup };
    vi.restoreAllMocks();
  });

  it("F-10.3: enforces 72-byte UTF-8 bcrypt ceiling across create/update/reset schemas (incl. multibyte Unicode)", () => {
    expect(MAX_PASSWORD_BYTES).toBe(72);

    const exactly72 = "a".repeat(72);
    const over72Ascii = "a".repeat(73);
    // 19 * 4-byte emoji = 76 UTF-8 bytes despite only 38 UTF-16 code units (< 128 chars)
    const over72Unicode = "🔐".repeat(19);
    const within72Unicode = "🔐".repeat(18); // 72 UTF-8 bytes

    expect(isWithinPasswordByteLimit(exactly72)).toBe(true);
    expect(isWithinPasswordByteLimit(within72Unicode)).toBe(true);
    expect(isWithinPasswordByteLimit(over72Ascii)).toBe(false);
    expect(isWithinPasswordByteLimit(over72Unicode)).toBe(false);

    expect(
      createUserSchema.safeParse({
        name: "Dr Test",
        email: "dr@hospital.org",
        password: over72Unicode,
        role: "DOCTOR",
      }).success
    ).toBe(false);
    expect(
      createUserSchema.safeParse({
        name: "Dr Test",
        email: "dr@hospital.org",
        password: within72Unicode,
        role: "DOCTOR",
      }).success
    ).toBe(true);
    expect(updateUserSchema.safeParse({ password: over72Ascii }).success).toBe(false);
    expect(updateUserSchema.safeParse({ password: exactly72 }).success).toBe(true);
    expect(
      passwordResetConfirmSchema.safeParse({
        token: "a".repeat(32),
        newPassword: over72Unicode,
      }).success
    ).toBe(false);
    expect(
      passwordResetConfirmSchema.safeParse({
        token: "a".repeat(32),
        newPassword: exactly72,
      }).success
    ).toBe(true);
  });

  it("F-10.5: blocks @hims.demo and subdomain demo emails on password reset in prod with uniform 200 payload", async () => {
    expect(isDemoEmail("admin@hims.demo")).toBe(true);
    expect(isDemoEmail("staff@sub.hims.demo")).toBe(true);
    expect(isDemoEmail("doctor@hospital.org")).toBe(false);

    Object.assign(process.env, { NODE_ENV: "production" });
    delete process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN;
    process.env.APP_ORIGIN = "https://portal.hospital.org";
    process.env.AUTH_SECRET = "valid-auth-secret-with-at-least-32-characters";

    expect(isDemoLoginBlockedInProd("admin@hims.demo")).toBe(true);
    expect(isDemoLoginBlockedInProd("admin@sub.hims.demo")).toBe(true);
    expect(isDemoLoginBlockedInProd("doctor@hospital.org")).toBe(false);

    const querySpy = vi.spyOn(prisma, "$queryRaw").mockResolvedValue([{ failures: 1 }] as never);
    const sendSpy = vi.fn().mockResolvedValue({ delivered: true, provider: "MOCK" });

    const res = await requestPasswordReset({
      email: "admin@hims.demo",
      clientIp: "203.0.113.10",
      requestOrigin: "https://portal.hospital.org",
      providerOverride: {
        name: "MOCK",
        configuredForProduction: true,
        sendResetLink: sendSpy,
      },
    });

    expect(res).toEqual({ accepted: true, message: ENUMERATION_FREE_RESET_MESSAGE });
    // Rate-limit buckets still executed (3 queries), but token RPC & email dispatch were skipped.
    expect(querySpy).toHaveBeenCalledTimes(3);
    expect(sendSpy).not.toHaveBeenCalled();

    process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN = "true";
    expect(isDemoLoginBlockedInProd("admin@hims.demo")).toBe(false);
  });

  it("F-10.6: splits password reset rate limit into ip_email (3) and global email (6)", () => {
    expect(PASSWORD_RESET_MAX_PER_IP_EMAIL).toBe(3);
    expect(PASSWORD_RESET_MAX_PER_EMAIL).toBe(6);
    expect(PASSWORD_RESET_MAX_PER_EMAIL).toBeGreaterThan(PASSWORD_RESET_MAX_PER_IP_EMAIL);
  });

  it("F-07: refundLoginEmailReservation runs one atomic CTE decrement/cleanup on unlocked emailKey", async () => {
    const execSpy = vi.spyOn(prisma, "$executeRaw").mockResolvedValue(1 as never);
    await refundLoginEmailReservation("Doctor@Hospital.org", new Date("2026-12-24T00:00:00.000Z"));
    expect(execSpy).toHaveBeenCalledTimes(1);
    const cteSql = String(execSpy.mock.calls[0][0]);
    expect(cteSql).toContain("WITH updated AS");
    expect(cteSql).toContain('"failures" = "failures" - 1');
    expect(cteSql).toContain('"failures" >= 1');
    expect(cteSql).toContain('"lockedUntil" IS NULL OR "lockedUntil" <=');
    expect(cteSql).toContain('DELETE FROM "LoginAttempt"');
    expect(cteSql).toContain('"failures" <= 0');
  });
});
