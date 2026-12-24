import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { signSessionToken } from "@/lib/session-token";
import { proxy } from "@/proxy";

describe("Batch E3-A.1 — Cross-Tab Facility Assertion & Demo Login Gate", () => {
  const testSecret = "e3a1-unit-test-auth-secret-32-plus-characters";

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("proxy rejects mismatched or blank X-Expected-Facility-Id with 409 FACILITY_CONTEXT_CHANGED across mutating methods & nested routes", async () => {
    vi.stubEnv("AUTH_SECRET", testSecret);
    vi.stubEnv("APP_ORIGIN", "http://localhost:3000");

    const token = await signSessionToken({
      sub: "usr_1",
      role: "RECEPTION",
      name: "Tab User",
      ver: 1,
      orgId: "org_a",
      facId: "fac_b",
    });

    const nestedMutatingCases = [
      { method: "POST", url: "http://localhost:3000/api/patients" },
      { method: "PATCH", url: "http://localhost:3000/api/patients/pat_1" },
      { method: "POST", url: "http://localhost:3000/api/bills/bill_1/payments" },
      { method: "POST", url: "http://localhost:3000/api/bills/bill_1/refunds" },
      { method: "PUT", url: "http://localhost:3000/api/bills/bill_1/items/item_1" },
      { method: "DELETE", url: "http://localhost:3000/api/bills/bill_1/items/item_1" },
      { method: "POST", url: "http://localhost:3000/api/discharges" },
      { method: "POST", url: "http://localhost:3000/api/patients/pat_1/allergies" },
    ];

    for (const c of nestedMutatingCases) {
      const reqMismatch = new NextRequest(c.url, {
        method: c.method,
        headers: {
          Origin: "http://localhost:3000",
          Cookie: `hims_session=${token}`,
          "X-Expected-Facility-Id": "fac_a",
        },
      });
      const resMismatch = await proxy(reqMismatch);
      expect(resMismatch.status).toBe(409);
      expect(resMismatch.headers.get("cache-control")).toBe("no-store");
      const json = (await resMismatch.json()) as { error?: { code?: string } };
      expect(json.error?.code).toBe("FACILITY_CONTEXT_CHANGED");
    }

    // Blank header also fails closed 409
    const reqBlank = new NextRequest("http://localhost:3000/api/patients", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        Cookie: `hims_session=${token}`,
        "X-Expected-Facility-Id": "   ",
      },
    });
    expect((await proxy(reqBlank)).status).toBe(409);

    // Matching facility passes through to route handler
    const reqMatch = new NextRequest("http://localhost:3000/api/patients", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        Cookie: `hims_session=${token}`,
        "X-Expected-Facility-Id": "fac_b",
      },
    });
    expect((await proxy(reqMatch)).status).toBe(200);

    // GET read requests and exempt auth/public/kiosk/cron endpoints pass through
    const reqExempt = new NextRequest("http://localhost:3000/api/auth/switch-facility", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        Cookie: `hims_session=${token}`,
        "X-Expected-Facility-Id": "fac_a",
      },
    });
    expect((await proxy(reqExempt)).status).toBe(200);

    const reqPublic = new NextRequest("http://localhost:3000/api/public/guest/book", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        Cookie: `hims_session=${token}`,
        "X-Expected-Facility-Id": "fac_a",
      },
    });
    expect((await proxy(reqPublic)).status).toBe(200);

    // Unauthenticated request carrying X-Expected-Facility-Id is NOT authenticated by the header
    const reqNoCookie = new NextRequest("http://localhost:3000/api/patients", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "X-Expected-Facility-Id": "fac_b",
      },
    });
    expect((await proxy(reqNoCookie)).status).toBe(200);
  });

  it("switch-facility rejects stale sessionVersion (401) and revoked target membership (403) inside tx without minting cookies", async () => {
    vi.stubEnv("AUTH_SECRET", testSecret);
    const token = await signSessionToken({
      sub: "usr_sw_1",
      role: "ADMIN",
      name: "Switcher",
      ver: 2,
      orgId: "org_a",
      facId: "fac_a",
    });

    const mockSetCookie = vi.fn();
    const txState = { sessionVersion: 3, membershipActive: true };
    const mfaState = { mfaEnabled: false, overdue: false };

    vi.doMock("@/services/mfa-service", () => ({
      getUserMfaStatus: vi.fn(async () => ({
        mfaEnabled: mfaState.mfaEnabled,
        enrolledAt: null,
        unusedRecoveryCount: 0,
        mfaGraceStartedAt: new Date().toISOString(),
        requiredForAdmin: false,
        graceExpiresAt: null,
        overdue: mfaState.overdue,
      })),
    }));

    vi.doMock("@/lib/auth", async () => {
      const actual = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth");
      return {
        ...actual,
        requireAuth: vi.fn(async () => ({
          id: "usr_sw_1",
          name: "Switcher",
          email: "sw@hospital.org",
          role: "ADMIN" as const,
          active: true,
          organizationId: "org_a",
          facilityId: "fac_a",
        })),
        listUserFacilities: vi.fn(async () => [
          {
            organizationId: "org_a",
            organizationName: "Org A",
            organizationSlug: "org-a",
            facilityId: "fac_b",
            facilityCode: "FACB",
            facilityName: "Facility B",
            timezone: "Asia/Kolkata",
            role: "ADMIN" as const,
            departmentId: null,
            doctorId: null,
          },
        ]),
        setSessionCookie: mockSetCookie,
      };
    });

    vi.doMock("@/lib/prisma", () => ({
      prisma: { $queryRaw: vi.fn() },
      withTenantTransaction: vi.fn(async (_ctx, fn) =>
        fn({
          user: {
            findUnique: vi.fn(async () => ({
              sessionVersion: txState.sessionVersion,
              active: true,
            })),
          },
          facility: {
            findFirst: vi.fn(async () => ({ id: "fac_b" })),
          },
          facilityMembership: {
            findFirst: vi.fn(async () =>
              txState.membershipActive ? { role: "ADMIN", departmentId: null } : null
            ),
          },
          doctor: {
            findFirst: vi.fn(async () => null),
          },
          auditLog: { create: vi.fn(async () => ({})) },
        })
      ),
    }));

    const route = await import("@/app/api/auth/switch-facility/route");
    const makeSwitchReq = () =>
      new NextRequest("http://localhost:3000/api/auth/switch-facility", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `hims_session=${token}`,
        },
        body: JSON.stringify({ facilityId: "fac_b" }),
      });

    // Stale sessionVersion (caller ver=2 vs DB sessionVersion=3) -> 401
    const resStale = await route.POST(makeSwitchReq());
    expect(resStale.status).toBe(401);
    expect(mockSetCookie).not.toHaveBeenCalled();

    // Version matches, but membership revoked concurrently inside tx -> 403
    txState.sessionVersion = 2;
    txState.membershipActive = false;
    const resRevoked = await route.POST(makeSwitchReq());
    expect(resRevoked.status).toBe(403);
    expect(mockSetCookie).not.toHaveBeenCalled();

    // Version matches & membership active -> 200 and cookie issued
    txState.membershipActive = true;
    const resOk = await route.POST(makeSwitchReq());
    expect(resOk.status).toBe(200);
    expect(mockSetCookie).toHaveBeenCalledTimes(1);

    // Track 3 P1-1: Password-only session switching into overdue ADMIN facility -> 403
    mfaState.overdue = true;
    const resOverdue = await route.POST(makeSwitchReq());
    expect(resOverdue.status).toBe(403);
    expect(mockSetCookie).toHaveBeenCalledTimes(1);

    // Track 3 P1-1: Password-only session switching when MFA is enabled -> 403
    mfaState.overdue = false;
    mfaState.mfaEnabled = true;
    const resMfaRequired = await route.POST(makeSwitchReq());
    expect(resMfaRequired.status).toBe(403);
    expect(mockSetCookie).toHaveBeenCalledTimes(1);
  });

  it("gates @hims.demo login server-side in production unless NEXT_PUBLIC_ENABLE_DEMO_LOGIN=true and removes hardcoded passwords from LoginForm client component", async () => {
    const loginFormSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/LoginForm.tsx"),
      "utf8"
    );
    expect(loginFormSrc).not.toContain("Admin@1234");
    expect(loginFormSrc).not.toContain("Reception@1234");
    expect(loginFormSrc).not.toContain("Doctor@1234");
    expect(loginFormSrc).toContain("demoLoginEnabled = false");

    const loginPageSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/(auth)/login/page.tsx"),
      "utf8"
    );
    expect(loginPageSrc).toContain("NEXT_PUBLIC_ENABLE_DEMO_LOGIN");

    const appShellSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/AppShell.tsx"),
      "utf8"
    );
    expect(appShellSrc).toContain("X-Expected-Facility-Id");
    expect(appShellSrc).toContain("BroadcastChannel");

    // Server-side login blocks @hims.demo in production when NEXT_PUBLIC_ENABLE_DEMO_LOGIN is unset
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_ENABLE_DEMO_LOGIN", "");
    vi.stubEnv("TRUSTED_IP_HEADER", "x-real-ip");
    vi.stubEnv("AUTH_SECRET", testSecret);

    const mockLookup = vi.fn(async () => []);
    const mockAuditExec = vi.fn(async () => 1);
    vi.doMock("@/lib/rate-limit", () => ({
      extractClientIp: vi.fn(() => "203.0.113.10"),
      reserveLoginAttempt: vi.fn(async () => undefined),
      clearLoginFailures: vi.fn(async () => undefined),
      refundLoginEmailReservation: vi.fn(async () => undefined),
    }));
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        $queryRaw: mockLookup,
        $executeRaw: mockAuditExec,
      },
      withTenantTransaction: vi.fn(),
    }));

    const loginRoute = await import("@/app/api/auth/login/route");
    const makeLoginReq = (email = "admin@hims.demo") =>
      new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-real-ip": "203.0.113.10",
        },
        body: JSON.stringify({
          email,
          password: "Admin@1234",
        }),
      });
    const res = await loginRoute.POST(makeLoginReq("  ADMIN@HIMS.DEMO  "));
    expect(res.status).toBe(401);
    expect(mockLookup).not.toHaveBeenCalled();
    expect(mockAuditExec).toHaveBeenCalledTimes(1);

    // Subdomain bypass also blocked
    const resSub = await loginRoute.POST(makeLoginReq("admin@sub.hims.demo"));
    expect(resSub.status).toBe(401);
    expect(mockLookup).not.toHaveBeenCalled();
    expect(mockAuditExec).toHaveBeenCalledTimes(2);

    // When explicitly opted in, lookup proceeds past the demo gate
    vi.stubEnv("NEXT_PUBLIC_ENABLE_DEMO_LOGIN", "true");
    const resOptIn = await loginRoute.POST(makeLoginReq("admin@hims.demo"));
    expect(resOptIn.status).toBe(401); // mockLookup returns [] (no DB row), proving gate opened
    expect(mockLookup).toHaveBeenCalledTimes(1);
  });
});
