import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockUpdateMany, mockCookiesGet, mockVerifySessionToken } = vi.hoisted(() => ({
  mockUpdateMany: vi.fn(async () => ({ count: 1 })),
  mockCookiesGet: vi.fn(() => ({ value: "signed.jwt.token" })),
  mockVerifySessionToken: vi.fn(async () => ({
    sub: "user_123",
    role: "ADMIN",
    name: "Test Admin",
    ver: 3,
    orgId: "org_123",
    facId: "fac_123",
  })),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: mockCookiesGet,
  })),
}));

vi.mock("@/lib/auth", () => ({
  clearSessionCookie: vi.fn(async () => undefined),
  readSessionCookieToken: vi.fn(() => "signed.jwt.token"),
  verifySessionToken: mockVerifySessionToken,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    loginAttempt: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => null),
      upsert: vi.fn(async () => ({})),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
  },
  withTenantTransaction: vi.fn(
    async (_tenant: unknown, fn: (tx: unknown) => Promise<unknown>) =>
      fn({ user: { updateMany: mockUpdateMany } })
  ),
}));

import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { hashPhoneHmac } from "@/lib/otp-crypto";
import { hashOpaqueToken } from "@/lib/queue-policy";
import {
  checkLoginRateLimit,
  enforceClientIpRateLimit,
  recordLoginFailure,
  reserveLoginAttempt,
} from "@/lib/rate-limit";

describe("Batch E1 — Security, Clinical Safety & Integrity Regressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("E-C01: /consultations uses PatientAllergy.substance (not allergen), resets state, guards races, disables switching while saving, and offers Retry", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "src/app/(dashboard)/consultations/page.tsx"),
      "utf8"
    );
    expect(src).toContain("resetConsultationForm");
    expect(src).toContain("new AbortController()");
    expect(src).toContain("detailRequestSeqRef");
    expect(src).toContain("isFormBlocked");
    expect(src).toContain("disabled={saving || isFormBlocked}");
    expect(src).toContain("disabled={saving}");
    expect(src).toContain("detailRetryTick");
    expect(src).toContain("Active Allergies:");
    expect(src).toContain("a.substance");
    expect(src).not.toContain("a.allergen");
    expect(src).toContain("if (a.id === selectedId)");
    expect(src).not.toMatch(/\.catch\(\(\)\s*=>\s*\{\s*\}\)/);

    const safetySvc = fs.readFileSync(
      path.join(process.cwd(), "src/services/clinical-safety-service.ts"),
      "utf8"
    );
    expect(safetySvc).toContain("mergedIntoPatientId: patientId");

    const bookingUi = fs.readFileSync(
      path.join(process.cwd(), "src/components/RemoteBookingFlow.tsx"),
      "utf8"
    );
    expect(bookingUi).toContain("idemKeyRef");
    expect(bookingUi).not.toContain("smsConsent: form.smsConsent");
    expect(bookingUi).toContain("...(form.smsConsent ? { smsConsent: true } : {})");

    const accessSvc = fs.readFileSync(
      path.join(process.cwd(), "src/services/patient-access-service.ts"),
      "utf8"
    );
    expect(accessSvc).toContain("if (!issued.replayed)");
    expect(accessSvc).toContain("tx.notificationDelivery.create");
    expect(accessSvc).toContain("await lockSlotInstanceForUpdate(tx, input.slotId);");
  });

  it("E-H01: privilege-separation.sql preserves user_has_other_org_membership(text) for hims_app only", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "prisma/sql/privilege-separation.sql"),
      "utf8"
    );
    expect(sql).toContain("public.user_has_other_org_membership(text)");
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.user_has_other_org_membership(text) FROM PUBLIC, "hims_audit_reader"'
    );
    expect(sql).toContain(
      'GRANT EXECUTE ON FUNCTION public.user_has_other_org_membership(text) TO "hims_app"'
    );
  });

  it("E-H02: phone hashes are keyed, domain-separated HMACs and never unsalted SHA-256", () => {
    const phone = "9876543210";
    const unsalted = hashOpaqueToken(phone);
    const otpHash = hashPhoneHmac(phone, "otp_phone");
    const guestHash = hashPhoneHmac(phone, "guest_ref");
    const auditHash = hashPhoneHmac(phone, "audit_dup_phone");

    expect(otpHash).toMatch(/^[0-9a-f]{64}$/);
    expect(guestHash).toMatch(/^[0-9a-f]{64}$/);
    expect(auditHash).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set([unsalted, otpHash, guestHash, auditHash]).size).toBe(4);

    const svc = fs.readFileSync(
      path.join(process.cwd(), "src/services/patient-access-service.ts"),
      "utf8"
    );
    expect(svc).not.toContain("hashOpaqueToken(canonicalPhone)");
    expect(svc).toContain('hashPhoneHmac(canonicalPhone, "audit_dup_phone")');
    expect(svc).toContain('hashPhoneHmac(canonicalPhone, "guest_ref")');
  });

  it("E-H04: fails closed (503 PROXY_IP_NOT_CONFIGURED) in production when client IP is unknown, and always includes ipKey", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(checkLoginRateLimit("unknown", "admin@hims.demo")).rejects.toMatchObject({
      statusCode: 503,
      code: "PROXY_IP_NOT_CONFIGURED",
    });
    await expect(recordLoginFailure("unknown", "admin@hims.demo")).rejects.toMatchObject({
      statusCode: 503,
      code: "PROXY_IP_NOT_CONFIGURED",
    });
    await expect(reserveLoginAttempt("unknown", "admin@hims.demo")).rejects.toMatchObject({
      statusCode: 503,
      code: "PROXY_IP_NOT_CONFIGURED",
    });
    await expect(
      enforceClientIpRateLimit("unknown", "guest_otp_ip", 20, 60_000)
    ).rejects.toMatchObject({
      statusCode: 503,
      code: "PROXY_IP_NOT_CONFIGURED",
    });

    // Valid IP succeeds in production
    await expect(checkLoginRateLimit("203.0.113.10", "admin@hims.demo")).resolves.toBeUndefined();
    await expect(
      enforceClientIpRateLimit("203.0.113.10", "guest_otp_ip", 20, 60_000)
    ).resolves.toBeUndefined();

    // Non-production includes ipKey even when ip === "unknown"
    vi.stubEnv("NODE_ENV", "test");
    const { prisma } = await import("@/lib/prisma");
    await checkLoginRateLimit("unknown", "admin@hims.demo");
    expect(prisma.loginAttempt.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          key: {
            in: [
              "login:ip_email:unknown:admin@hims.demo",
              "login:email:admin@hims.demo",
              "login:ip:unknown",
            ],
          },
        },
      })
    );
  });

  it("E-M07: POST /api/auth/logout scopes sessionVersion increment to payload.ver", async () => {
    const res = await logoutPost();
    expect(res.status).toBe(200);
    expect(mockUpdateMany).toHaveBeenCalledWith({
      where: { id: "user_123", sessionVersion: 3 },
      data: { sessionVersion: { increment: 1 } },
    });
  });
});
