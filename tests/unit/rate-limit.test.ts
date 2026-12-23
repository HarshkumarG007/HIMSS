import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { bucketStore } = vi.hoisted(() => ({
  bucketStore: new Map<
    string,
    {
      key: string;
      failures: number;
      windowStart: Date;
      lockedUntil: Date | null;
      updatedAt: Date;
    }
  >(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    loginAttempt: {
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: {
            key?:
              | { in: string[] }
              | { startsWith?: string; endsWith?: string };
            windowStart?: { gte: Date };
          };
        }) => {
          if (where.key && "in" in where.key) {
            return where.key.in
              .map((key) => bucketStore.get(key))
              .filter((row): row is NonNullable<typeof row> => Boolean(row))
              .map((row) => ({ key: row.key, lockedUntil: row.lockedUntil }));
          }
          const startsWith =
            where.key && "startsWith" in where.key ? where.key.startsWith : undefined;
          const endsWith =
            where.key && "endsWith" in where.key ? where.key.endsWith : undefined;
          const gte = where.windowStart?.gte;
          return Array.from(bucketStore.values())
            .filter((row) => {
              if (startsWith && !row.key.startsWith(startsWith)) return false;
              if (endsWith && !row.key.endsWith(endsWith)) return false;
              if (gte && row.windowStart.getTime() < gte.getTime()) return false;
              return true;
            })
            .map((row) => ({ key: row.key, lockedUntil: row.lockedUntil }));
        }
      ),
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => {
        const row = bucketStore.get(where.key);
        return row
          ? {
              failures: row.failures,
              windowStart: row.windowStart,
              lockedUntil: row.lockedUntil,
            }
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
          const next = existing
            ? { ...existing, ...update, updatedAt: new Date() }
            : { ...create, updatedAt: new Date() };
          bucketStore.set(where.key, next);
          return next;
        }
      ),
      deleteMany: vi.fn(
        async ({
          where,
        }: {
          where: {
            key?: string | { in: string[] };
            updatedAt?: { lt: Date };
            OR?: Array<Record<string, unknown>>;
          };
        }) => {
          let count = 0;
          if (typeof where.key === "string") {
            if (bucketStore.delete(where.key)) count++;
          } else if (where.key?.in) {
            for (const k of where.key.in) {
              if (bucketStore.delete(k)) count++;
            }
          } else if (where.updatedAt?.lt) {
            for (const [k, v] of bucketStore.entries()) {
              if (v.updatedAt.getTime() < where.updatedAt.lt.getTime()) {
                bucketStore.delete(k);
                count++;
              }
            }
          }
          return { count };
        }
      ),
    },
  },
}));

import {
  checkLoginRateLimit,
  clearLoginFailures,
  enforceActorRateLimit,
  extractClientIp,
  pruneExpiredLoginAttempts,
  recordLoginFailure,
  reserveLoginAttempt,
} from "@/lib/rate-limit";

describe("Login rate limiting", () => {
  beforeEach(() => {
    bucketStore.clear();
  });

  it("fails closed against spoofed proxy headers and trusts only configured proxy headers", () => {
    const reqVercel = new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: {
        "x-forwarded-for": "198.51.100.99, 10.0.0.1",
        "x-vercel-forwarded-for": "203.0.113.55",
      },
    });
    // Without VERCEL=1, TRUST_PROXY_PLATFORM=vercel, TRUSTED_IP_HEADER, or TRUST_X_FORWARDED_FOR=true -> fail closed!
    expect(extractClientIp(reqVercel)).toBe("unknown");

    const reqXffOnly = new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.10, 10.0.0.2" },
    });
    expect(extractClientIp(reqXffOnly)).toBe("unknown");

    // Non-Vercel default does not blindly trust cf-connecting-ip or x-real-ip
    const reqSpoofedCf = new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: {
        "cf-connecting-ip": "198.51.100.1",
        "x-real-ip": "192.0.2.5",
      },
    });
    expect(extractClientIp(reqSpoofedCf)).toBe("unknown");

    // Explicit opt-in TRUST_X_FORWARDED_FOR=true reads rightmost hop only
    vi.stubEnv("TRUST_X_FORWARDED_FOR", "true");
    try {
      expect(extractClientIp(reqXffOnly)).toBe("10.0.0.2");
    } finally {
      vi.unstubAllEnvs();
    }

    // On Vercel (VERCEL=1), trust x-vercel-forwarded-for exclusively
    vi.stubEnv("VERCEL", "1");
    try {
      const reqVercelMissing = new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "cf-connecting-ip": "198.51.100.1",
          "x-real-ip": "192.0.2.5",
          "x-forwarded-for": "203.0.113.99",
        },
      });
      expect(extractClientIp(reqVercelMissing)).toBe("unknown");
      expect(extractClientIp(reqVercel)).toBe("203.0.113.55");
    } finally {
      vi.unstubAllEnvs();
    }

    // Explicit opt-in TRUSTED_IP_HEADER for Cloudflare deployments
    vi.stubEnv("TRUSTED_IP_HEADER", "cf-connecting-ip");
    try {
      expect(extractClientIp(reqSpoofedCf)).toBe("198.51.100.1");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("prevents a single attacker IP from triggering a global account lockout DoS", async () => {
    const t0 = new Date("2026-12-18T10:00:00.000Z");
    const attackerIp = "198.51.100.77";
    const victimIp = "203.0.113.9";

    for (let i = 0; i < 12; i++) {
      await recordLoginFailure(attackerIp, "admin@hims.demo", t0);
    }

    // Attacker IP is locked
    await expect(
      checkLoginRateLimit(attackerIp, "admin@hims.demo", t0)
    ).rejects.toMatchObject({ statusCode: 429, code: "RATE_LIMITED" });

    // Legitimate admin on a distinct IP is NOT locked out
    await expect(
      checkLoginRateLimit(victimIp, "admin@hims.demo", t0)
    ).resolves.toBeUndefined();

    // Once a second distinct IP contributes failures and cumulative >= 10, global email lock engages
    await recordLoginFailure("203.0.113.88", "admin@hims.demo", t0);
    await expect(
      checkLoginRateLimit(victimIp, "admin@hims.demo", t0)
    ).rejects.toMatchObject({ statusCode: 429, code: "RATE_LIMITED" });
  });

  it("enforces per-actor rate limits for expensive routes using LoginAttempt buckets", async () => {
    const t0 = new Date("2026-12-18T10:00:00.000Z");
    for (let i = 0; i < 3; i++) {
      await expect(
        enforceActorRateLimit("adm_1", "audit_export", 3, 60_000, t0)
      ).resolves.toBeUndefined();
    }
    await expect(
      enforceActorRateLimit("adm_1", "audit_export", 3, 60_000, t0)
    ).rejects.toMatchObject({
      statusCode: 429,
      code: "RATE_LIMITED",
      headers: { "Retry-After": "60" },
    });
    // Separate actor is unaffected
    await expect(
      enforceActorRateLimit("adm_2", "audit_export", 3, 60_000, t0)
    ).resolves.toBeUndefined();
  });

  it("locks after 5 consecutive failures for (ip, email), enforces account-scoped cooldown on IP rotation, and resets cleanly", async () => {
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

    // Rotating IP bypass attempt fails once account email bucket hits 10 failures
    for (let i = 1; i <= 5; i++) {
      await recordLoginFailure(`203.0.113.${i}`, "admin@hims.demo", t0);
    }
    await expect(
      checkLoginRateLimit("203.0.113.250", "admin@hims.demo", t0)
    ).rejects.toMatchObject({
      statusCode: 429,
      code: "RATE_LIMITED",
    });

    // Cooldown expires after 5 minutes (never permanent DoS lockout)
    const afterCooldown = new Date(t0.getTime() + 5 * 60 * 1000 + 1000);
    await expect(
      checkLoginRateLimit("198.51.100.7", "admin@hims.demo", afterCooldown)
    ).resolves.toBeUndefined();

    // Clearing removes only the caller's (ip, email) bucket; global distributed email lock persists until cooldown
    await clearLoginFailures("198.51.100.7", "admin@hims.demo");
    await expect(
      checkLoginRateLimit("198.51.100.7", "admin@hims.demo", t0)
    ).rejects.toMatchObject({ statusCode: 429, code: "RATE_LIMITED" });
    await expect(
      checkLoginRateLimit("198.51.100.7", "admin@hims.demo", afterCooldown)
    ).resolves.toBeUndefined();
  });

  it("does not lock shared NAT accounts after 20 failures and prunes expired rows", async () => {
    const t0 = new Date("2026-12-16T10:00:00.000Z");
    const natIp = "198.51.100.200";

    for (let i = 1; i <= 20; i++) {
      await recordLoginFailure(natIp, `staff${i}@hims.demo`, t0);
    }

    await expect(
      checkLoginRateLimit(natIp, "staff21@hims.demo", t0)
    ).resolves.toBeUndefined();

    const row = bucketStore.get("login:email:staff1@hims.demo");
    if (row) {
      row.updatedAt = new Date(t0.getTime() - 25 * 60 * 60 * 1000);
    }
    const deletedCount = await pruneExpiredLoginAttempts(t0);
    expect(deletedCount).toBe(1);
  });

  it("fails closed when the rate-limiter database operation fails", async () => {
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.loginAttempt.findMany).mockRejectedValueOnce(
      new Error("P1001: Database unreachable")
    );
    await expect(
      checkLoginRateLimit("203.0.113.10", "admin@hims.demo")
    ).rejects.toThrow(/Database unreachable/);

    vi.mocked(prisma.loginAttempt.upsert).mockRejectedValueOnce(
      new Error("Write failed")
    );
    await expect(
      recordLoginFailure("203.0.113.10", "admin@hims.demo")
    ).rejects.toThrow(/Write failed/);
  });

  it("atomically reserves attempts pre-auth, blocks on the 6th request before bcrypt, and releases on valid sign-in", async () => {
    const t0 = new Date("2026-12-18T10:00:00.000Z");
    for (let attempt = 1; attempt <= 5; attempt++) {
      await expect(
        reserveLoginAttempt("198.51.100.42", "reserve@hims.demo", t0)
      ).resolves.toBeUndefined();
    }

    await expect(
      reserveLoginAttempt("198.51.100.42", "reserve@hims.demo", t0)
    ).rejects.toMatchObject({
      statusCode: 429,
      code: "RATE_LIMITED",
    });

    await clearLoginFailures("198.51.100.42", "reserve@hims.demo");
    await expect(
      reserveLoginAttempt("198.51.100.42", "reserve@hims.demo", t0)
    ).resolves.toBeUndefined();
  });
});
