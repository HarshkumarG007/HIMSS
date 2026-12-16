import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { bucketStore } = vi.hoisted(() => ({
  bucketStore: new Map<
    string,
    { key: string; failures: number; windowStart: Date; lockedUntil: Date | null }
  >(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    loginAttempt: {
      findMany: vi.fn(async ({ where }: { where: { key: { in: string[] } } }) =>
        where.key.in
          .map((key) => bucketStore.get(key))
          .filter((row): row is NonNullable<typeof row> => Boolean(row))
          .map((row) => ({ key: row.key, lockedUntil: row.lockedUntil }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => {
        const row = bucketStore.get(where.key);
        return row
          ? { failures: row.failures, windowStart: row.windowStart }
          : null;
      }),
      upsert: vi.fn(
        async ({
          where,
          update,
          create,
        }: {
          where: { key: string };
          update: { failures: number; windowStart: Date; lockedUntil: Date | null };
          create: {
            key: string;
            failures: number;
            windowStart: Date;
            lockedUntil: Date | null;
          };
        }) => {
          const existing = bucketStore.get(where.key);
          const next = existing ? { ...existing, ...update } : { ...create };
          bucketStore.set(where.key, next);
          return next;
        }
      ),
      deleteMany: vi.fn(async ({ where }: { where: { key: string } }) => {
        bucketStore.delete(where.key);
        return { count: 1 };
      }),
    },
  },
}));

import {
  checkLoginRateLimit,
  clearLoginFailures,
  extractClientIp,
  recordLoginFailure,
} from "@/lib/rate-limit";

describe("Login rate limiting", () => {
  beforeEach(() => {
    bucketStore.clear();
  });

  it("extracts the leftmost forwarded IP cleanly", () => {
    const req = new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.10, 10.0.0.1" },
    });
    expect(extractClientIp(req)).toBe("203.0.113.10");
  });

  it("locks after 5 consecutive failures for (ip, email) with Retry-After and clears after success or cooldown", async () => {
    const t0 = new Date("2026-12-16T10:00:00.000Z");

    for (let i = 0; i < 4; i++) {
      await recordLoginFailure("198.51.100.7", "admin@hims.demo", t0);
      await expect(
        checkLoginRateLimit("198.51.100.7", "admin@hims.demo", t0)
      ).resolves.toBeUndefined();
    }

    await recordLoginFailure("198.51.100.7", "admin@hims.demo", t0);

    let capturedError: unknown;
    try {
      await checkLoginRateLimit("198.51.100.7", "admin@hims.demo", t0);
    } catch (error) {
      capturedError = error;
    }

    expect(capturedError).toMatchObject({
      statusCode: 429,
      code: "RATE_LIMITED",
      headers: { "Retry-After": "300" },
    });

    // Cooldown expires after 5 minutes
    const afterCooldown = new Date(t0.getTime() + 5 * 60 * 1000 + 1000);
    await expect(
      checkLoginRateLimit("198.51.100.7", "admin@hims.demo", afterCooldown)
    ).resolves.toBeUndefined();

    // Clearing removes the ip+email lock immediately
    await clearLoginFailures("198.51.100.7", "admin@hims.demo");
    await expect(
      checkLoginRateLimit("198.51.100.7", "admin@hims.demo", t0)
    ).resolves.toBeUndefined();
  });
});
