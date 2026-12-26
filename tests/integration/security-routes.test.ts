import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Prisma } from "@/generated/prisma/client";

const { mockState, prismaMock } = vi.hoisted(() => {
  const mockState = {
    currentUser: null as null | {
      id: string;
      name: string;
      email: string;
      role: "ADMIN" | "RECEPTION" | "DOCTOR";
      active: boolean;
      doctorId?: string | null;
      organizationId?: string;
      facilityId?: string;
    },
  };

  const prismaMock = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
      const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
      if (
        sql.includes("nextval") ||
        sql.includes("next_uhid_seq") ||
        sql.includes("next_bill_seq")
      ) {
        return [{ seq: 99 }];
      }
      if (sql.includes("lookup_user_for_login")) {
        const u = await prismaMock.user.findUnique({ where: { email: String(vals[0] ?? "") } });
        if (!u) return [];
        return [
          {
            user_id: u.id,
            name: u.name,
            email: u.email,
            password_hash: u.passwordHash,
            role: u.role,
            active: u.active,
            session_version: u.sessionVersion ?? 1,
            memberships: [
              {
                organizationId: "org_default",
                facilityId: "fac_default",
                departmentId: "dep_general",
                role: u.role,
                doctorId: null,
              },
            ],
          },
        ];
      }
      if (sql.includes("get_user_mfa_status")) {
        return [
          {
            mfa_enabled: false,
            enrolled_at: null,
            unused_recovery_count: 0,
            mfa_grace_started_at: new Date(),
          },
        ];
      }
      if (sql.includes("create_user_with_membership")) {
        const created = await prismaMock.user.create({
          data: {
            id: vals[0],
            name: vals[2],
            email: vals[3],
            passwordHash: vals[4],
            role: vals[5],
            active: vals[6],
          },
        });
        return [created];
      }
      return [{ "?column?": 1 }];
    }),
    $transaction: vi.fn(async (cb: (tx: typeof prismaMock) => Promise<unknown>) =>
      cb(prismaMock)
    ),
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    auditLog: { create: vi.fn(), findMany: vi.fn(), count: vi.fn(async () => 0) },
    auditExport: {
      create: vi.fn(async () => ({ id: "aud_export_1" })),
      findFirst: vi.fn(async () => null),
    },
    doctor: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    ward: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    bed: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    bill: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), count: vi.fn() },
    billItem: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    payment: { create: vi.fn() },
    admission: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn() },
    appointment: { count: vi.fn(), findMany: vi.fn() },
    patient: {
      count: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn((...args: unknown[]) => (prismaMock.patient.findUnique as (...a: unknown[]) => unknown)(...args)),
    },
    discharge: { findMany: vi.fn() },
    loginAttempt: {
      findMany: vi.fn(async () => [] as Array<{ key: string; lockedUntil: Date | null }>),
      findUnique: vi.fn<
        (args: { where: { key: string } }) => Promise<{
          failures: number;
          windowStart: Date;
          lockedUntil: Date | null;
        } | null>
      >(async () => null),
      upsert: vi.fn<
        (args: {
          where: { key: string };
          update: { failures: number; windowStart: Date; lockedUntil: Date | null };
          create: { failures: number; windowStart: Date; lockedUntil: Date | null };
        }) => Promise<{ failures: number; windowStart: Date; lockedUntil: Date | null }>
      >(async ({ create }) => create),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
  };

  return { mockState, prismaMock };
});

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  const { assertAuthenticated, assertPermission, assertRole } = await import("@/lib/rbac");
  return {
    ...actual,
    setSessionCookie: vi.fn(async () => {}),
    clearSessionCookie: vi.fn(async () => {}),
    getCurrentUser: vi.fn(async () => mockState.currentUser),
    requireAuth: vi.fn(async () => assertAuthenticated(mockState.currentUser)),
    requireRole: vi.fn(async (roles) =>
      assertRole(mockState.currentUser, roles)
    ),
    requirePermission: vi.fn(async (permission) =>
      assertPermission(mockState.currentUser, permission)
    ),
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
  withTransaction: prismaMock.$transaction,
  withTenantRead: vi.fn(async (_tenant: unknown, cb: (tx: typeof prismaMock) => Promise<unknown>) =>
    cb(prismaMock)
  ),
  withTenantTransaction: vi.fn(
    async (_tenant: unknown, cb: (tx: typeof prismaMock) => Promise<unknown>) =>
      prismaMock.$transaction(cb)
  ),
}));

import { hashPassword } from "@/lib/password";
import * as passwordLib from "@/lib/password";
import { proxy } from "@/proxy";
import {
  GET as catchallGet,
  POST as catchallPost,
  DELETE as catchallDelete,
} from "@/app/api/[...catchall]/route";
import { GET as getHealth } from "@/app/api/health/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as getMe } from "@/app/api/auth/me/route";
import { GET as getAuditLogs } from "@/app/api/audit-logs/route";
import { GET as exportAuditLogs } from "@/app/api/audit-logs/export/route";
import { GET as getDashboard } from "@/app/api/dashboard/route";
import { GET as getReports } from "@/app/api/reports/overview/route";
import { GET as getUsers, POST as createUser } from "@/app/api/users/route";
import { PATCH as patchUser } from "@/app/api/users/[id]/route";
import { POST as createDoctor } from "@/app/api/doctors/route";
import { PATCH as patchDoctor } from "@/app/api/doctors/[id]/route";
import { POST as createWard } from "@/app/api/wards/route";
import { POST as createBed } from "@/app/api/beds/route";
import { PATCH as patchBed } from "@/app/api/beds/[id]/route";
import { POST as createPatient } from "@/app/api/patients/route";
import { PATCH as patchPatient } from "@/app/api/patients/[id]/route";
import { GET as getBills, POST as createBill } from "@/app/api/bills/route";
import { POST as saveConsultation } from "@/app/api/consultations/route";
import { PATCH as patchBill } from "@/app/api/bills/[id]/route";
import { POST as addBillItem } from "@/app/api/bills/[id]/items/route";
import {
  PATCH as patchBillItem,
  DELETE as deleteBillItem,
} from "@/app/api/bills/[id]/items/[itemId]/route";
import { POST as postPayment } from "@/app/api/bills/[id]/payments/route";
import { GET as getDischarges, POST as postDischarge } from "@/app/api/discharges/route";

function collectApiRouteFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectApiRouteFiles(full));
    } else if (entry.name === "route.ts") {
      results.push(full);
    }
  }
  return results;
}

function makeReq(
  urlPath: string,
  method: string,
  body?: unknown,
  headers?: Record<string, string>
) {
  return new NextRequest(new URL(urlPath, "http://localhost:3000"), {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Route inventory, RBAC matrix, no-store headers & zero-leak checks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.currentUser = null;
  });

  it("verifies every non-public route under src/app/api enforces auth/RBAC and handleApiError", () => {
    const apiRoot = path.resolve(process.cwd(), "src/app/api");
    const routeFiles = collectApiRouteFiles(apiRoot);
    expect(routeFiles.length).toBeGreaterThanOrEqual(28);

    const publicRoutes = new Set([
      "[...catchall]/route.ts",
      "auth/login/route.ts",
      "auth/logout/route.ts",
      "auth/mfa/challenge/route.ts",
      "auth/password-reset/request/route.ts",
      "auth/password-reset/confirm/route.ts",
      "health/route.ts",
      "public/display/[facilityCode]/route.ts",
      "public/queue/[code]/route.ts",
      "public/queue/[code]/cancel/route.ts",
      "public/slots/route.ts",
      "public/guest/otp/route.ts",
      "public/guest/book/route.ts",
      "public/shared-records/redeem/route.ts",
      "platform/auth/login/route.ts",
      "platform/auth/mfa/verify/route.ts",
      "platform/auth/passkey/challenge/route.ts",
      "platform/auth/passkey/verify/route.ts",
      "platform/auth/logout/route.ts",
    ]);

    for (const file of routeFiles) {
      const rel = path.relative(apiRoot, file).replace(/\\/g, "/");
      const src = fs.readFileSync(file, "utf8");

      if (!publicRoutes.has(rel)) {
        const hasAuthCheck =
          src.includes("requirePermission(") ||
          src.includes("requireRole(") ||
          src.includes("requireAuth(") ||
          src.includes("requireKioskDevice(") ||
          src.includes("verifyCronAuthorization(") ||
          src.includes("requirePlatformPrincipal(") ||
          src.includes("requirePlatformOwner(");
        expect(hasAuthCheck, `Missing auth guard in ${rel}`).toBe(true);
      }

      if (rel !== "health/route.ts") {
        expect(src.includes("handleApiError("), `Missing handleApiError in ${rel}`).toBe(
          true
        );
      }

      if (/export async function GET\(\s*\)/.test(src)) {
        expect(
          src.includes('export const dynamic = "force-dynamic"'),
          `Parameterless GET route ${rel} must export dynamic = "force-dynamic"`
        ).toBe(true);
      }
    }
  });

  it("emits no-store Cache-Control and X-Content-Type-Options on private & health API responses", async () => {
    const healthRes = await getHealth();
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("cache-control")).toContain("no-store");
    expect(healthRes.headers.get("x-content-type-options")).toBe("nosniff");

    const unauthRes = await getMe();
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get("cache-control")).toContain("no-store");
  });

  it("returns 401 when unauthenticated across every protected endpoint", async () => {
    const checks = [
      getAuditLogs(makeReq("/api/audit-logs", "GET")),
      exportAuditLogs(makeReq("/api/audit-logs/export", "GET")),
      getDashboard(),
      getReports(makeReq("/api/reports/overview", "GET")),
      getUsers(makeReq("/api/users", "GET")),
      patchUser(makeReq("/api/users/u1", "PATCH", { active: false }), {
        params: Promise.resolve({ id: "u1" }),
      }),
      createDoctor(makeReq("/api/doctors", "POST", {})),
      patchDoctor(makeReq("/api/doctors/d1", "PATCH", {}), {
        params: Promise.resolve({ id: "d1" }),
      }),
      createWard(makeReq("/api/wards", "POST", {})),
      createBed(makeReq("/api/beds", "POST", {})),
      patchBed(makeReq("/api/beds/b1", "PATCH", { status: "CLEANING" }), {
        params: Promise.resolve({ id: "b1" }),
      }),
      getBills(makeReq("/api/bills", "GET")),
      patchBill(makeReq("/api/bills/bill1", "PATCH", { discountPaise: 0 }), {
        params: Promise.resolve({ id: "bill1" }),
      }),
      addBillItem(makeReq("/api/bills/bill1/items", "POST", {}), {
        params: Promise.resolve({ id: "bill1" }),
      }),
      patchBillItem(makeReq("/api/bills/bill1/items/i1", "PATCH", {}), {
        params: Promise.resolve({ id: "bill1", itemId: "i1" }),
      }),
      deleteBillItem(makeReq("/api/bills/bill1/items/i1", "DELETE"), {
        params: Promise.resolve({ id: "bill1", itemId: "i1" }),
      }),
      postPayment(makeReq("/api/bills/bill1/payments", "POST", {}), {
        params: Promise.resolve({ id: "bill1" }),
      }),
      getDischarges(makeReq("/api/discharges", "GET")),
    ];

    const responses = await Promise.all(checks);
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toContain("no-store");
    }
  });

  it("enforces backend 403 restrictions for DOCTOR and RECEPTION roles", async () => {
    mockState.currentUser = {
      id: "doc_u1",
      name: "Dr. Sharma",
      email: "dr.sharma@hims.demo",
      role: "DOCTOR",
      active: true,
      doctorId: "doc_1",
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    const docForbidden = await Promise.all([
      getUsers(makeReq("/api/users", "GET")),
      getAuditLogs(makeReq("/api/audit-logs", "GET")),
      exportAuditLogs(makeReq("/api/audit-logs/export", "GET")),
      getReports(makeReq("/api/reports/overview", "GET")),
      getBills(makeReq("/api/bills", "GET")),
      patchBill(makeReq("/api/bills/bill1", "PATCH", { discountPaise: 0 }), {
        params: Promise.resolve({ id: "bill1" }),
      }),
      deleteBillItem(makeReq("/api/bills/bill1/items/i1", "DELETE"), {
        params: Promise.resolve({ id: "bill1", itemId: "i1" }),
      }),
      postPayment(makeReq("/api/bills/bill1/payments", "POST", {}), {
        params: Promise.resolve({ id: "bill1" }),
      }),
      getDischarges(makeReq("/api/discharges", "GET")),
      postDischarge(makeReq("/api/discharges", "POST", {})),
    ]);
    for (const res of docForbidden) {
      expect(res.status).toBe(403);
    }

    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    const recForbidden = await Promise.all([
      getUsers(makeReq("/api/users", "GET")),
      patchUser(makeReq("/api/users/u1", "PATCH", { active: false }), {
        params: Promise.resolve({ id: "u1" }),
      }),
      createDoctor(makeReq("/api/doctors", "POST", {})),
      patchDoctor(makeReq("/api/doctors/d1", "PATCH", { active: false }), {
        params: Promise.resolve({ id: "d1" }),
      }),
      createWard(makeReq("/api/wards", "POST", {})),
      createBed(makeReq("/api/beds", "POST", {})),
      patchBed(makeReq("/api/beds/b1", "PATCH", { status: "MAINTENANCE" }), {
        params: Promise.resolve({ id: "b1" }),
      }),
      getAuditLogs(makeReq("/api/audit-logs", "GET")),
      exportAuditLogs(makeReq("/api/audit-logs/export", "GET")),
    ]);
    for (const res of recForbidden) {
      expect(res.status).toBe(403);
    }
  });

  it("rejects unknown/tampered mass-assignment body fields via strict Zod schemas (400)", async () => {
    mockState.currentUser = {
      id: "admin_1",
      name: "Admin",
      email: "admin@hims.demo",
      role: "ADMIN",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    const injectedResponses = await Promise.all([
      createPatient(
        makeReq("/api/patients", "POST", {
          fullName: "Strict Test",
          ageYears: 30,
          gender: "MALE",
          phone: "9876543210",
          address: "10 MG Road, Bengaluru",
          emergencyContactName: "Contact",
          emergencyContactPhone: "9876543211",
          uhid: "HIMS-FORGED-9999",
        })
      ),
      patchPatient(
        makeReq("/api/patients/p1", "PATCH", {
          phone: "9876543219",
          uhid: "HIMS-FORGED-9999",
        }),
        { params: Promise.resolve({ id: "p1" }) }
      ),
      patchUser(
        makeReq("/api/users/u1", "PATCH", {
          active: false,
          passwordHash: "$2b$10$forged",
        }),
        { params: Promise.resolve({ id: "u1" }) }
      ),
      patchBill(
        makeReq("/api/bills/b1", "PATCH", {
          discountPaise: 500,
          balancePaise: 0,
        }),
        { params: Promise.resolve({ id: "b1" }) }
      ),
      postPayment(
        makeReq("/api/bills/b1/payments", "POST", {
          amountPaise: 50000,
          mode: "CASH",
          recordedById: "forged_actor",
        }),
        { params: Promise.resolve({ id: "b1" }) }
      ),
      postDischarge(
        makeReq("/api/discharges", "POST", {
          admissionId: "adm_1",
          diagnosis: "Recovered",
          summary: "Stable discharge summary",
          advice: "Hydrate",
          overrideById: "forged_admin",
        })
      ),
    ]);

    for (const res of injectedResponses) {
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("blocks cross-origin mutating API calls in proxy.ts while allowing same-origin forwarded hosts", async () => {
    const crossOrigin = makeReq(
      "/api/patients",
      "POST",
      { fullName: "Test" },
      {
        host: "himss-portal.vercel.app",
        origin: "https://evil.example.com",
      }
    );
    const crossRes = await proxy(crossOrigin);
    expect(crossRes.status).toBe(403);
    const crossJson = await crossRes.json();
    expect(crossJson.error.code).toBe("FORBIDDEN_ORIGIN");

    const prevVercel = process.env.VERCEL;
    process.env.VERCEL = "1";
    const sameOriginMultiHop = makeReq(
      "/api/patients",
      "POST",
      { fullName: "Test" },
      {
        "x-forwarded-host": "himss-portal.vercel.app, internal-edge.local",
        "x-forwarded-proto": "https",
        origin: "https://himss-portal.vercel.app",
      }
    );
    const sameRes = await proxy(sameOriginMultiHop);
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    expect(sameRes.status).toBe(200);

    // Untrusted x-forwarded-host spoofing without trusted proxy platform MUST fail 403
    const spoofedFwd = makeReq(
      "/api/patients",
      "POST",
      { fullName: "Test" },
      {
        host: "himss-portal.vercel.app",
        "x-forwarded-host": "evil.example.com",
        origin: "https://evil.example.com",
      }
    );
    expect((await proxy(spoofedFwd)).status).toBe(403);

    // Explicit Origin: null MUST fail 403
    const nullOrigin = makeReq(
      "/api/patients",
      "POST",
      { fullName: "Test" },
      {
        host: "himss-portal.vercel.app",
        origin: "null",
      }
    );
    expect((await proxy(nullOrigin)).status).toBe(403);

    // Explicit APP_ORIGIN allowlist checks full scheme+host+port
    const prevAppOrigin = process.env.APP_ORIGIN;
    process.env.APP_ORIGIN = "https://himss-portal.vercel.app";
    try {
      const wrongScheme = makeReq(
        "/api/patients",
        "POST",
        { fullName: "Test" },
        { host: "himss-portal.vercel.app", origin: "http://himss-portal.vercel.app" }
      );
      expect((await proxy(wrongScheme)).status).toBe(403);
      const allowedOrigin = makeReq(
        "/api/patients",
        "POST",
        { fullName: "Test" },
        { host: "internal.local", origin: "https://himss-portal.vercel.app" }
      );
      expect((await proxy(allowedOrigin)).status).toBe(200);
    } finally {
      if (prevAppOrigin === undefined) delete process.env.APP_ORIGIN;
      else process.env.APP_ORIGIN = prevAppOrigin;
    }

    const crossSiteFetchMetadata = makeReq(
      "/api/patients",
      "POST",
      { fullName: "Test" },
      {
        host: "himss-portal.vercel.app",
        "sec-fetch-site": "cross-site",
      }
    );
    const crossSiteRes = await proxy(crossSiteFetchMetadata);
    expect(crossSiteRes.status).toBe(403);

    const crossReferer = makeReq(
      "/api/patients",
      "POST",
      { fullName: "Test" },
      {
        host: "himss-portal.vercel.app",
        referer: "https://evil.example.com/attack.html",
      }
    );
    const crossRefererRes = await proxy(crossReferer);
    expect(crossRefererRes.status).toBe(403);

    // /login must NOT redirect away solely on JWT signature in Edge proxy (revoked sessionVersion safeguard)
    const loginReqWithCookie = new NextRequest(new URL("/login?next=%2Fpatients", "https://himss-portal.vercel.app"), {
      method: "GET",
      headers: { cookie: "hims_session=dummy.jwt.token" },
    });
    const loginProxyRes = await proxy(loginReqWithCookie);
    expect(loginProxyRes.status).toBe(200);
    expect(loginProxyRes.headers.get("location")).toBeNull();

    // Per-request cryptographic CSP nonce without 'unsafe-inline' + locked-down API CSP
    const csp1 = loginProxyRes.headers.get("content-security-policy") ?? "";
    const loginProxyRes2 = await proxy(loginReqWithCookie);
    const csp2 = loginProxyRes2.headers.get("content-security-policy") ?? "";
    expect(csp1).toContain("'strict-dynamic'");
    expect(csp1).toContain("'nonce-");
    expect(csp1).not.toContain("'unsafe-inline'");
    expect(csp1).not.toBe(csp2);
    expect(sameRes.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(crossRes.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("never exposes passwordHash in login or user management responses", async () => {
    const passwordHash = await hashPassword("Admin@1234");
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: "u_admin",
      name: "System Administrator",
      email: "admin@hims.demo",
      passwordHash,
      role: "ADMIN",
      active: true,
      sessionVersion: 1,
      doctorProfile: null,
    });

    const loginRes = await loginPost(
      makeReq("/api/auth/login", "POST", {
        email: "admin@hims.demo",
        password: "Admin@1234",
      })
    );
    expect(loginRes.status).toBe(200);
    const loginText = JSON.stringify(await loginRes.json());
    expect(loginText).not.toContain("passwordHash");
    expect(loginText).not.toContain(passwordHash);

    mockState.currentUser = {
      id: "u_admin",
      name: "System Administrator",
      email: "admin@hims.demo",
      role: "ADMIN",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    prismaMock.user.create.mockResolvedValueOnce({
      id: "u_new",
      name: "Nurse Test",
      email: "nurse.test@hims.demo",
      role: "RECEPTION",
      active: true,
      createdAt: new Date(),
    });
    prismaMock.user.findMany.mockResolvedValueOnce([
      {
        id: "u_new",
        name: "Nurse Test",
        email: "nurse.test@hims.demo",
        role: "RECEPTION",
        active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        doctorProfile: null,
      },
    ]);

    const createRes = await createUser(
      makeReq("/api/users", "POST", {
        name: "Nurse Test",
        email: "nurse.test@hims.demo",
        password: "Password@123",
        role: "RECEPTION",
      })
    );
    expect(createRes.status).toBe(201);
    expect(JSON.stringify(await createRes.json())).not.toContain("passwordHash");

    const listRes = await getUsers(makeReq("/api/users", "GET"));
    expect(listRes.status).toBe(200);
    expect(JSON.stringify(await listRes.json())).not.toContain("passwordHash");
  });

  it("enforces ADMIN consultation restriction, EMAIL_EXISTS, last-admin floor, and duplicate admission bill mapping", async () => {
    mockState.currentUser = {
      id: "u_admin",
      name: "System Administrator",
      email: "admin@hims.demo",
      role: "ADMIN",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    const consultRes = await saveConsultation(
      makeReq("/api/consultations", "POST", {
        appointmentId: "appt_1",
        symptoms: "Fever",
        diagnosis: "Viral",
        notes: "Notes",
        advice: "Rest",
        prescriptions: [],
      })
    );
    expect(consultRes.status).toBe(403);

    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    prismaMock.user.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Unique failed", {
        code: "P2002",
        clientVersion: "7.10.1",
        meta: { target: ["email"] },
      })
    );
    const dupUserRes = await createUser(
      makeReq("/api/users", "POST", {
        name: "Dup Admin",
        email: "dup@hims.demo",
        password: "Password@123",
        role: "RECEPTION",
      })
    );
    expect(dupUserRes.status).toBe(409);
    expect((await dupUserRes.json()).error.code).toBe("EMAIL_EXISTS");

    prismaMock.user.findUnique
      .mockResolvedValueOnce({
        id: "u_admin_2",
        role: "ADMIN",
        active: true,
        email: "admin2@hims.demo",
      })
      .mockResolvedValueOnce({
        id: "u_admin_2",
        role: "ADMIN",
        active: true,
        email: "admin2@hims.demo",
      });
    prismaMock.user.count.mockResolvedValueOnce(1);
    const lastAdminRes = await patchUser(
      makeReq("/api/users/u_admin_2", "PATCH", { active: false }),
      { params: Promise.resolve({ id: "u_admin_2" }) }
    );
    expect(lastAdminRes.status).toBe(422);
    expect((await lastAdminRes.json()).error.code).toBe(
      "CANNOT_REMOVE_LAST_ADMIN"
    );

    prismaMock.bill.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Unique failed", {
        code: "P2002",
        clientVersion: "7.10.1",
        meta: { target: ["admissionId"] },
      })
    );
    prismaMock.patient.findUnique.mockResolvedValueOnce({ id: "pat_1" });
    prismaMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_1",
      patientId: "pat_1",
      bill: null,
    });

    const dupBillRes = await createBill(
      makeReq("/api/bills", "POST", {
        patientId: "pat_1",
        admissionId: "adm_1",
        items: [],
      })
    );
    expect(dupBillRes.status).toBe(409);
    expect((await dupBillRes.json()).error.code).toBe("DUPLICATE_ADMISSION_BILL");
  });

  it("fails closed (500, no session cookie, user lookup aborted) when the rate-limiter DB operation fails", async () => {
    prismaMock.loginAttempt.findMany.mockRejectedValueOnce(
      new Error("P1001: Database connection failed")
    );

    const res = await loginPost(
      makeReq("/api/auth/login", "POST", {
        email: "admin@hims.demo",
        password: "Admin@1234",
      })
    );

    expect(res.status).toBe(500);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
  });

  it("allows ADMIN to export a tamper-evident SHA-256 hash-chained audit snapshot without mutating AuditLog (AuditExport metadata only)", async () => {
    mockState.currentUser = {
      id: "admin_1",
      name: "Admin",
      email: "admin@hims.demo",
      role: "ADMIN",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    const createdAt = new Date("2026-12-17T08:00:00.000Z");
    prismaMock.auditLog.count.mockResolvedValueOnce(2);
    prismaMock.auditLog.findMany.mockResolvedValueOnce([
      {
        id: "aud_test_1",
        seq: BigInt(10),
        actorUserId: "admin_1",
        action: "USER_CREATED",
        entityType: "User",
        entityId: "u_2",
        details: { role: "RECEPTION" },
        createdAt,
      },
      {
        id: "aud_test_2",
        seq: BigInt(11),
        actorUserId: "admin_1",
        action: "BILL_CREATED",
        entityType: "Bill",
        entityId: "b_1",
        details: { totalPaise: 50000 },
        createdAt,
      },
    ]);

    const res = await exportAuditLogs(makeReq("/api/audit-logs/export?limit=1", "GET"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");

    const body = await res.json();
    expect(body.data.totalRecords).toBe(2);
    expect(body.data.truncated).toBe(true);
    expect(body.data.hasMore).toBe(true);
    expect(body.data.nextCursor).toBe("10");
    expect(body.data.manifest.metadata.recordCount).toBe(1);
    expect(body.data.manifest.integrity.recordsSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(body.data.jsonlContent).toContain('"action":"USER_CREATED"');
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
    expect(prismaMock.auditExport.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorUserId: "admin_1",
          recordCount: 1,
          totalRecords: 2,
          truncated: true,
          status: "COMPLETE",
        }),
      })
    );

    // R2: invalid, negative, zero, empty, and INT8-overflow cursors return 400 (never 500)
    for (const bad of ["abc", "-1", "0", "", "99999999999999999999999"]) {
      const badRes = await exportAuditLogs(
        makeReq(`/api/audit-logs/export?cursor=${encodeURIComponent(bad)}`, "GET")
      );
      expect(badRes.status).toBe(400);
    }
  });

  it("Sprint 1: returns JSON 404 with security headers for unknown /api/* routes across methods", async () => {
    for (const handler of [catchallGet, catchallPost, catchallDelete]) {
      const res = await handler();
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const json = await res.json();
      expect(json.error.code).toBe("NOT_FOUND");
    }
  });

  it("Sprint 1: rejects oversized JSON payloads with 413 (declared and streamed) and rejects non-numeric pagination with 400", async () => {
    // 4 KB cap on /api/auth/login (with Content-Length)
    const oversizedLogin = makeReq("/api/auth/login", "POST", {
      email: "admin@hims.demo",
      password: "a".repeat(5000),
    });
    const loginRes = await loginPost(oversizedLogin);
    expect(loginRes.status).toBe(413);
    expect((await loginRes.json()).error.code).toBe("PAYLOAD_TOO_LARGE");

    // 64 KB cap on /api/patients without Content-Length header (streaming check)
    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };
    const hugeBody = JSON.stringify({ fullName: "x".repeat(70_000) });
    const streamReq = new NextRequest("http://localhost:3000/api/patients", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(hugeBody));
          controller.close();
        },
      }),
    });
    const patRes = await createPatient(streamReq);
    expect(patRes.status).toBe(413);

    // Non-numeric pagination returns 400 VALIDATION_ERROR on list routes
    const badPageRes = await getBills(makeReq("/api/bills?page=abc", "GET"));
    expect(badPageRes.status).toBe(400);
    expect((await badPageRes.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("Sprint 1: executes dummy bcrypt verification on missing user login for timing equalization", async () => {
    const spy = vi.spyOn(passwordLib, "verifyPassword");
    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    prismaMock.auditLog.create.mockResolvedValueOnce({});

    try {
      const res = await loginPost(
        makeReq("/api/auth/login", "POST", {
          email: "nobody@hims.demo",
          password: "wrong-password-123",
        })
      );
      expect(res.status).toBe(401);
      expect(spy).toHaveBeenCalledWith(
        "wrong-password-123",
        passwordLib.DUMMY_PASSWORD_HASH
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("Sprint 1: rate-limits GET /api/audit-logs/export (10/min) and GET /api/reports/overview (30/min)", async () => {
    mockState.currentUser = {
      id: "admin_rl",
      name: "Admin RL",
      email: "admin.rl@hims.demo",
      role: "ADMIN",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };
    const buckets = new Map<
      string,
      { failures: number; windowStart: Date; lockedUntil: Date | null }
    >();
    prismaMock.loginAttempt.findUnique.mockImplementation(
      async ({ where }: { where: { key: string } }) => buckets.get(where.key) ?? null
    );
    prismaMock.loginAttempt.upsert.mockImplementation(
      async ({
        where,
        update,
        create,
      }: {
        where: { key: string };
        update: { failures: number; windowStart: Date; lockedUntil: Date | null };
        create: { failures: number; windowStart: Date; lockedUntil: Date | null };
      }) => {
        const next = buckets.has(where.key) ? update : create;
        buckets.set(where.key, next);
        return next;
      }
    );
    prismaMock.auditLog.findMany.mockResolvedValue([]);
    prismaMock.bill.findMany.mockResolvedValue([]);
    prismaMock.admission.findMany.mockResolvedValue([]);

    for (let i = 0; i < 10; i++) {
      const r = await exportAuditLogs(makeReq("/api/audit-logs/export", "GET"));
      expect(r.status).toBe(200);
    }
    const blockedExport = await exportAuditLogs(
      makeReq("/api/audit-logs/export", "GET")
    );
    expect(blockedExport.status).toBe(429);
    expect(blockedExport.headers.get("retry-after")).toBeTruthy();

    for (let i = 0; i < 30; i++) {
      const r = await getReports(makeReq("/api/reports/overview", "GET"));
      expect(r.status).toBe(200);
    }
    const blockedReport = await getReports(makeReq("/api/reports/overview", "GET"));
    expect(blockedReport.status).toBe(429);
    expect(blockedReport.headers.get("retry-after")).toBeTruthy();
  });
});
