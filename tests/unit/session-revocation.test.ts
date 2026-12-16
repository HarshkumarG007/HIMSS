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
    });
    cookieStore.set(SESSION_COOKIE_NAME, token);

    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: "u_1",
      name: "Dr. Rao",
      email: "dr.rao@hims.demo",
      role: "DOCTOR",
      active: true,
      sessionVersion: 2,
      doctorProfile: { id: "doc_1" },
    });

    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("accepts token when ver matches DB sessionVersion and revokes on logout", async () => {
    const token = await signSessionToken({
      sub: "u_1",
      role: "DOCTOR",
      name: "Dr. Rao",
      ver: 2,
    });
    cookieStore.set(SESSION_COOKIE_NAME, token);

    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: "u_1",
      name: "Dr. Rao",
      email: "dr.rao@hims.demo",
      role: "DOCTOR",
      active: true,
      sessionVersion: 2,
      doctorProfile: { id: "doc_1" },
    });

    const user = await getCurrentUser();
    expect(user).toMatchObject({ id: "u_1", role: "DOCTOR", doctorId: "doc_1" });

    const res = await logoutPost();
    expect(res.status).toBe(200);
    expect(prismaMock.user.updateMany).toHaveBeenCalledWith({
      where: { id: "u_1" },
      data: { sessionVersion: { increment: 1 } },
    });
    expect(cookieStore.has(SESSION_COOKIE_NAME)).toBe(false);
  });
});
