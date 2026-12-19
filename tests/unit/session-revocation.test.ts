import { beforeEach, describe, expect, it, vi } from "vitest";

const { cookieStore, prismaMock } = vi.hoisted(() => ({
  cookieStore: new Map<string, string>(),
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
      const value = cookieStore.get(name);
      return value ? { name, value } : undefined;
    },
    set: (name: string, value: string, opts?: { maxAge?: number }) => {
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
  getCurrentUser,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "@/lib/auth";
import { POST as logoutPost } from "@/app/api/auth/logout/route";

describe("Server-side session revocation", () => {
  beforeEach(() => {
    cookieStore.clear();
    prismaMock.user.findUnique.mockReset();
    prismaMock.user.updateMany.mockClear();
  });

  it("rejects stale tokens whose ver lags behind DB sessionVersion", async () => {
    const token = await signSessionToken({
      sub: "u_1",
      role: "DOCTOR",
      name: "Dr. Rao",
      ver: 1,
      orgId: "org_default",
      facId: "fac_default",
    });
    cookieStore.set(SESSION_COOKIE_NAME, token);

    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: "u_1",
      name: "Dr. Rao",
      email: "dr.rao@hims.demo",
      role: "DOCTOR",
      active: true,
      sessionVersion: 2,
      doctorProfiles: [{ id: "doc_1" }],
    });

    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("accepts token when ver matches DB sessionVersion and revokes on logout", async () => {
    const token = await signSessionToken({
      sub: "u_1",
      role: "DOCTOR",
      name: "Dr. Rao",
      ver: 2,
      orgId: "org_default",
      facId: "fac_default",
    });
    cookieStore.set(SESSION_COOKIE_NAME, token);

    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: "u_1",
      name: "Dr. Rao",
      email: "dr.rao@hims.demo",
      role: "DOCTOR",
      active: true,
      sessionVersion: 2,
      doctorProfiles: [{ id: "doc_1" }],
    });

    const user = await getCurrentUser();
    expect(user).toMatchObject({
      id: "u_1",
      role: "DOCTOR",
      doctorId: "doc_1",
      organizationId: "org_default",
      facilityId: "fac_default",
    });

    const res = await logoutPost();
    expect(res.status).toBe(200);
    expect(prismaMock.user.updateMany).toHaveBeenCalledWith({
      where: { id: "u_1", sessionVersion: 2 },
      data: { sessionVersion: { increment: 1 } },
    });
    expect(cookieStore.has(SESSION_COOKIE_NAME)).toBe(false);
  });
});
