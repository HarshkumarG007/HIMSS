import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { cookieStore, cookieSetCalls, prismaMock } = vi.hoisted(() => ({
  cookieStore: new Map<string, string>(),
  cookieSetCalls: [] as Array<{ name: string; value: string; opts: Record<string, unknown> }>,
  prismaMock: {
    user: {
      findUnique: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
  },
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const val = cookieStore.get(name);
      return val !== undefined ? { name, value: val } : undefined;
    },
    set: (name: string, value: string, opts: Record<string, unknown> = {}) => {
      cookieSetCalls.push({ name, value, opts });
      if (opts?.maxAge === 0 || !value) {
        cookieStore.delete(name);
      } else {
        cookieStore.set(name, value);
      }
    },
  })),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
  withTenantTransaction: vi.fn(
    async (_tenant: unknown, cb: (tx: typeof prismaMock) => Promise<unknown>) => cb(prismaMock)
  ),
}));

import {
  clearSessionCookie,
  getCurrentUser,
  HOST_SESSION_COOKIE_NAME,
  readSessionCookieToken,
  resolveSessionCookieConfig,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  signSessionToken,
} from "@/lib/auth";
import { proxy } from "@/proxy";
import { POST as logoutPost } from "@/app/api/auth/logout/route";

describe("Traps 6 & 7 — Protocol-gated __Host- cookies, dual-name reads, conditional Doctor join & React cache()", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    cookieStore.clear();
    cookieSetCalls.length = 0;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("emits __Host-hims_session + Secure on HTTPS / COOKIE_SECURE=true and bare hims_session on loopback & LAN HTTP", async () => {
    const httpsReq = new NextRequest("http://internal-edge/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-proto": "https" },
    });
    const httpsCfg = resolveSessionCookieConfig(httpsReq);
    expect(httpsCfg).toEqual({
      name: HOST_SESSION_COOKIE_NAME,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: true,
    });
    expect("domain" in httpsCfg).toBe(false);

    await setSessionCookie("tok_https", httpsReq);
    const lastHttpsSet = cookieSetCalls.at(-1)!;
    expect(lastHttpsSet.name).toBe("__Host-hims_session");
    expect(lastHttpsSet.opts).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: true,
    });
    expect("domain" in lastHttpsSet.opts).toBe(false);

    // Loopback HTTP -> non-Secure bare name (works with scripts, undici & plain HTTP containers)
    const loopbackReq = new NextRequest("http://127.0.0.1:3000/api/auth/login", {
      method: "POST",
    });
    expect(resolveSessionCookieConfig(loopbackReq)).toMatchObject({
      name: SESSION_COOKIE_NAME,
      secure: false,
      path: "/",
    });

    // LAN IP HTTP -> non-Secure bare name (allows phone/tablet local network testing)
    const lanReq = new NextRequest("http://192.168.1.42:3000/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-proto": "http" },
    });
    expect(resolveSessionCookieConfig(lanReq)).toMatchObject({
      name: SESSION_COOKIE_NAME,
      secure: false,
      path: "/",
    });

    // Explicit COOKIE_SECURE=true forces __Host- prefix regardless of request protocol
    vi.stubEnv("COOKIE_SECURE", "true");
    expect(resolveSessionCookieConfig(lanReq)).toMatchObject({
      name: HOST_SESSION_COOKIE_NAME,
      secure: true,
      path: "/",
    });

    // Unset COOKIE_SECURE with NODE_ENV=production MUST default to secure (__Host- prefix, no Domain)
    vi.unstubAllEnvs();
    vi.stubEnv("NODE_ENV", "production");
    const prodCfg = resolveSessionCookieConfig(lanReq);
    expect(prodCfg).toEqual({
      name: HOST_SESSION_COOKIE_NAME,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: true,
    });
    expect("domain" in prodCfg).toBe(false);
    // In secure production mode, unprefixed shadow cookie hims_session MUST be ignored!
    expect(
      readSessionCookieToken({
        get: (n) => (n === SESSION_COOKIE_NAME ? { value: "shadow_tok" } : undefined),
      })
    ).toBeUndefined();
    expect(
      readSessionCookieToken({
        get: (n) => (n === HOST_SESSION_COOKIE_NAME ? { value: "real_host_tok" } : { value: "shadow_tok" }),
      })
    ).toBe("real_host_tok");
  });

  it("reads both __Host-hims_session and hims_session in proxy & logout and clears both cookie names", async () => {
    const token = await signSessionToken({
      sub: "u_dual_1",
      role: "ADMIN",
      name: "Admin",
      ver: 1,
      orgId: "org_default",
      facId: "fac_default",
    });

    // 1. Proxy accepts legacy hims_session AND __Host-hims_session
    const hostProxyReq = new NextRequest("https://himss-portal.vercel.app/dashboard", {
      headers: { cookie: `${HOST_SESSION_COOKIE_NAME}=${token}` },
    });
    const hostProxyRes = await proxy(hostProxyReq);
    expect(hostProxyRes.status).toBe(200);

    const legacyProxyReq = new NextRequest("http://192.168.1.10:3000/dashboard", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    });
    const legacyProxyRes = await proxy(legacyProxyReq);
    expect(legacyProxyRes.status).toBe(200);

    expect(
      readSessionCookieToken({
        get: (n) => (n === HOST_SESSION_COOKIE_NAME ? { value: "host_v" } : { value: "plain_v" }),
      })
    ).toBe("host_v");
    expect(
      readSessionCookieToken({
        get: (n) => (n === SESSION_COOKIE_NAME ? { value: "plain_v" } : undefined),
      })
    ).toBe("plain_v");

    // 2. Logout revokes sessionVersion from __Host-hims_session AND clears both cookies
    cookieStore.set(HOST_SESSION_COOKIE_NAME, token);
    cookieStore.set(SESSION_COOKIE_NAME, token);
    const logoutRes = await logoutPost();
    expect(logoutRes.status).toBe(200);
    expect(prismaMock.user.updateMany).toHaveBeenCalledWith({
      where: { id: "u_dual_1", sessionVersion: 1 },
      data: { sessionVersion: { increment: 1 } },
    });
    await clearSessionCookie();
    expect(cookieStore.size).toBe(0);
    expect(cookieSetCalls.map((c) => c.name)).toContain(HOST_SESSION_COOKIE_NAME);
    expect(cookieSetCalls.map((c) => c.name)).toContain(SESSION_COOKIE_NAME);
  });

  it("omits doctorProfiles join for ADMIN/RECEPTION while including it strictly for DOCTOR and rejecting role drift", async () => {
    const adminToken = await signSessionToken({
      sub: "u_adm_1",
      role: "ADMIN",
      name: "System Admin",
      ver: 1,
      orgId: "org_default",
      facId: "fac_default",
    });
    cookieStore.set(HOST_SESSION_COOKIE_NAME, adminToken);
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: "u_adm_1",
      name: "System Admin",
      email: "admin@hims.demo",
      role: "ADMIN",
      active: true,
      sessionVersion: 1,
    });

    const adminUser = await getCurrentUser();
    expect(adminUser).toEqual({
      id: "u_adm_1",
      name: "System Admin",
      email: "admin@hims.demo",
      role: "ADMIN",
      active: true,
      doctorId: null,
      organizationId: "org_default",
      facilityId: "fac_default",
      departmentId: null,
    });
    const adminSelect = prismaMock.user.findUnique.mock.calls[0]?.[0]?.select;
    expect(adminSelect).not.toHaveProperty("doctorProfiles");

    // DOCTOR includes facility-scoped doctorProfiles relation
    const docToken = await signSessionToken({
      sub: "u_doc_1",
      role: "DOCTOR",
      name: "Dr Sharma",
      ver: 1,
      orgId: "org_default",
      facId: "fac_default",
    });
    cookieStore.clear();
    cookieStore.set(SESSION_COOKIE_NAME, docToken);
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: "u_doc_1",
      name: "Dr Sharma",
      email: "dr.sharma@hims.demo",
      role: "DOCTOR",
      active: true,
      sessionVersion: 1,
      doctorProfiles: [{ id: "doc_prof_1" }],
    });

    const docUser = await getCurrentUser();
    expect(docUser?.doctorId).toBe("doc_prof_1");
    expect(docUser?.organizationId).toBe("org_default");
    expect(docUser?.facilityId).toBe("fac_default");
    const docSelect = prismaMock.user.findUnique.mock.calls[1]?.[0]?.select;
    expect(docSelect).toHaveProperty("doctorProfiles");

    // Role drift between JWT payload and DB row fails closed (returns null)
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: "u_doc_1",
      name: "Dr Sharma",
      email: "dr.sharma@hims.demo",
      role: "RECEPTION",
      active: true,
      sessionVersion: 1,
      doctorProfiles: [],
    });
    await expect(getCurrentUser()).resolves.toBeNull();
  });
});
