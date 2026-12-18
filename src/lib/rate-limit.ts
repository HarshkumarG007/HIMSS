import type { NextRequest } from "next/server";
import { prisma } from "./prisma";
import { tooManyRequests } from "./errors";

export const LOGIN_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const LOGIN_LOCK_MS = 5 * 60 * 1000; // 5 minutes cooldown (never permanent lockout)
export const MAX_FAILURES_PER_IP_EMAIL = 5;
export const MAX_FAILURES_PER_EMAIL = 10;

// Soft shared-NAT burst control (never locks out unrelated hospital users on low typos)
export const IP_BURST_WINDOW_MS = 2 * 60 * 1000; // 2 minutes
export const IP_BURST_LOCK_MS = 60 * 1000; // 1 minute burst cooldown
export const MAX_FAILURES_PER_IP_BURST = 50;

export const LOGIN_RETENTION_MS = 24 * 60 * 60 * 1000; // 24h GC retention

const VALID_IP_REGEX = /^[0-9a-fA-F:.]{2,64}$/;

function sanitizeIpCandidate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 64);
  if (!trimmed || !VALID_IP_REGEX.test(trimmed)) return null;
  return trimmed;
}

/**
 * Resolves the client IP using trusted hosting proxy headers first (`x-vercel-forwarded-for`,
 * `cf-connecting-ip`, `x-real-ip`), falling back only to the rightmost entry of `x-forwarded-for`
 * (closest proxy hop) rather than client-spoofable leftmost entries.
 */
export function extractClientIp(request: NextRequest): string {
  const trustedSingleHeaders = [
    request.headers.get("x-vercel-forwarded-for"),
    request.headers.get("cf-connecting-ip"),
    request.headers.get("x-real-ip"),
  ];

  for (const candidate of trustedSingleHeaders) {
    const parsed = sanitizeIpCandidate(candidate);
    if (parsed) return parsed;
  }

  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded
      .split(",")
      .map((part) => sanitizeIpCandidate(part))
      .filter((part): part is string => Boolean(part));
    if (parts.length > 0) {
      return parts[parts.length - 1];
    }
  }

  return "unknown";
}

export function getThrottleKeys(ip: string, email: string) {
  const cleanEmail = email.trim().toLowerCase();
  return {
    ipEmailKey: `login:ip_email:${ip}:${cleanEmail}`,
    emailKey: `login:email:${cleanEmail}`,
    ipKey: `login:ip:${ip}`,
  };
}

function hasLoginAttemptTable(): boolean {
  return Boolean(
    (prisma as unknown as { loginAttempt?: { findMany?: unknown } }).loginAttempt
      ?.findMany
  );
}

function hasAtomicExecuteRaw(): boolean {
  return typeof (prisma as unknown as { $executeRaw?: unknown }).$executeRaw === "function";
}

export async function pruneExpiredLoginAttempts(
  now: Date = new Date()
): Promise<number> {
  const loginAttemptApi = (
    prisma as unknown as {
      loginAttempt?: {
        deleteMany?: (args: unknown) => Promise<{ count: number }>;
      };
    }
  ).loginAttempt;
  if (!loginAttemptApi?.deleteMany) return 0;

  const retentionCutoff = new Date(now.getTime() - LOGIN_RETENTION_MS);
  try {
    const result = await loginAttemptApi.deleteMany({
      where: {
        updatedAt: { lt: retentionCutoff },
        OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
      },
    });
    return result.count;
  } catch {
    return 0;
  }
}

export async function checkLoginRateLimit(
  ip: string,
  email: string,
  now: Date = new Date()
): Promise<void> {
  if (!hasLoginAttemptTable()) return;

  // Bounded opportunistic garbage collection on expired buckets
  if (Math.random() < 0.05) {
    void pruneExpiredLoginAttempts(now);
  }

  const { ipEmailKey, emailKey, ipKey } = getThrottleKeys(ip, email);
  const keys = ip === "unknown" ? [ipEmailKey, emailKey] : [ipEmailKey, emailKey, ipKey];

  const rows = await prisma.loginAttempt.findMany({
    where: { key: { in: keys } },
    select: { key: true, lockedUntil: true },
  });

  const activeLocks = rows
    .filter((r) => r.lockedUntil && r.lockedUntil.getTime() > now.getTime())
    .map((r) => r.lockedUntil!.getTime());

  if (activeLocks.length > 0) {
    const maxUnlock = Math.max(...activeLocks);
    const retryAfterSec = Math.ceil((maxUnlock - now.getTime()) / 1000);
    throw tooManyRequests(
      `Too many failed sign-in attempts. Please try again in ${retryAfterSec} seconds.`,
      retryAfterSec
    );
  }
}

async function incrementBucketAtomic(
  key: string,
  windowMs: number,
  maxFailures: number,
  lockMs: number,
  now: Date
): Promise<void> {
  const windowCutoff = new Date(now.getTime() - windowMs);
  const lockUntilDate = new Date(now.getTime() + lockMs);
  const initialLockedUntil = maxFailures <= 1 ? lockUntilDate : null;

  if (hasAtomicExecuteRaw()) {
    await prisma.$executeRaw`
      INSERT INTO "LoginAttempt" ("key", "failures", "windowStart", "lockedUntil", "updatedAt")
      VALUES (
        ${key},
        1,
        ${now}::timestamp(3),
        ${initialLockedUntil}::timestamp(3),
        ${now}::timestamp(3)
      )
      ON CONFLICT ("key") DO UPDATE SET
        "failures" = CASE
          WHEN "LoginAttempt"."windowStart" < ${windowCutoff}::timestamp(3) THEN 1
          ELSE "LoginAttempt"."failures" + 1
        END,
        "windowStart" = CASE
          WHEN "LoginAttempt"."windowStart" < ${windowCutoff}::timestamp(3) THEN ${now}::timestamp(3)
          ELSE "LoginAttempt"."windowStart"
        END,
        "lockedUntil" = CASE
          WHEN (
            CASE
              WHEN "LoginAttempt"."windowStart" < ${windowCutoff}::timestamp(3) THEN 1
              ELSE "LoginAttempt"."failures" + 1
            END
          ) >= ${maxFailures}::integer
            THEN ${lockUntilDate}::timestamp(3)
          ELSE NULL
        END,
        "updatedAt" = ${now}::timestamp(3)
    `;
    return;
  }

  // Fallback strictly for unit-test mocks without $executeRaw
  const existing = await prisma.loginAttempt.findUnique({
    where: { key },
    select: { failures: true, windowStart: true },
  });

  const withinWindow =
    existing && now.getTime() - existing.windowStart.getTime() <= windowMs;
  const nextFailures = withinWindow ? existing.failures + 1 : 1;
  const nextWindowStart = withinWindow ? existing.windowStart : now;
  const lockedUntil = nextFailures >= maxFailures ? lockUntilDate : null;

  await prisma.loginAttempt.upsert({
    where: { key },
    update: {
      failures: nextFailures,
      windowStart: nextWindowStart,
      lockedUntil,
    },
    create: {
      key,
      failures: nextFailures,
      windowStart: nextWindowStart,
      lockedUntil,
    },
  });
}

export async function recordLoginFailure(
  ip: string,
  email: string,
  now: Date = new Date()
): Promise<void> {
  if (!hasLoginAttemptTable()) return;
  const { ipEmailKey, emailKey, ipKey } = getThrottleKeys(ip, email);

  const updates: Promise<void>[] = [
    incrementBucketAtomic(
      ipEmailKey,
      LOGIN_WINDOW_MS,
      MAX_FAILURES_PER_IP_EMAIL,
      LOGIN_LOCK_MS,
      now
    ),
    incrementBucketAtomic(
      emailKey,
      LOGIN_WINDOW_MS,
      MAX_FAILURES_PER_EMAIL,
      LOGIN_LOCK_MS,
      now
    ),
  ];

  if (ip !== "unknown") {
    updates.push(
      incrementBucketAtomic(
        ipKey,
        IP_BURST_WINDOW_MS,
        MAX_FAILURES_PER_IP_BURST,
        IP_BURST_LOCK_MS,
        now
      )
    );
  }

  await Promise.all(updates);
}

export async function clearLoginFailures(
  ip: string,
  email: string
): Promise<void> {
  if (!hasLoginAttemptTable()) return;
  const { ipEmailKey, emailKey, ipKey } = getThrottleKeys(ip, email);

  await prisma.loginAttempt.deleteMany({
    where: { key: { in: [ipEmailKey, emailKey] } },
  });

  if (ip !== "unknown" && hasAtomicExecuteRaw()) {
    await prisma.$executeRaw`
      UPDATE "LoginAttempt"
      SET "failures" = GREATEST(0, "failures" - 1),
          "lockedUntil" = NULL,
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "key" = ${ipKey}
    `;
  }
}

async function reserveBucketAtomic(
  key: string,
  windowMs: number,
  maxFailures: number,
  lockMs: number,
  now: Date
): Promise<void> {
  const windowCutoff = new Date(now.getTime() - windowMs);
  const lockUntilDate = new Date(now.getTime() + lockMs);
  const initialLockedUntil = maxFailures <= 1 ? lockUntilDate : null;

  if (hasAtomicExecuteRaw() && typeof (prisma as { $queryRaw?: unknown }).$queryRaw === "function") {
    const rows = await prisma.$queryRaw<
      Array<{ failures: number; lockedUntil: Date | null }>
    >`
      INSERT INTO "LoginAttempt" ("key", "failures", "windowStart", "lockedUntil", "updatedAt")
      VALUES (
        ${key},
        1,
        ${now}::timestamp(3),
        ${initialLockedUntil}::timestamp(3),
        ${now}::timestamp(3)
      )
      ON CONFLICT ("key") DO UPDATE SET
        "failures" = CASE
          WHEN ("LoginAttempt"."lockedUntil" IS NOT NULL AND "LoginAttempt"."lockedUntil" <= ${now}::timestamp(3))
               OR "LoginAttempt"."windowStart" < ${windowCutoff}::timestamp(3)
            THEN 1
          ELSE "LoginAttempt"."failures" + 1
        END,
        "windowStart" = CASE
          WHEN ("LoginAttempt"."lockedUntil" IS NOT NULL AND "LoginAttempt"."lockedUntil" <= ${now}::timestamp(3))
               OR "LoginAttempt"."windowStart" < ${windowCutoff}::timestamp(3)
            THEN ${now}::timestamp(3)
          ELSE "LoginAttempt"."windowStart"
        END,
        "lockedUntil" = CASE
          WHEN "LoginAttempt"."lockedUntil" IS NOT NULL AND "LoginAttempt"."lockedUntil" > ${now}::timestamp(3)
            THEN "LoginAttempt"."lockedUntil"
          WHEN (
            CASE
              WHEN ("LoginAttempt"."lockedUntil" IS NOT NULL AND "LoginAttempt"."lockedUntil" <= ${now}::timestamp(3))
                   OR "LoginAttempt"."windowStart" < ${windowCutoff}::timestamp(3)
                THEN 1
              ELSE "LoginAttempt"."failures" + 1
            END
          ) >= ${maxFailures}::integer
            THEN ${lockUntilDate}::timestamp(3)
          ELSE NULL
        END,
        "updatedAt" = ${now}::timestamp(3)
      RETURNING "failures", "lockedUntil"
    `;
    const row = rows[0];
    if (
      row &&
      row.failures > maxFailures &&
      row.lockedUntil &&
      row.lockedUntil.getTime() > now.getTime()
    ) {
      const retryAfterSec = Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 1000);
      throw tooManyRequests(
        `Too many failed sign-in attempts. Please try again in ${retryAfterSec} seconds.`,
        retryAfterSec
      );
    }
    return;
  }

  // Fallback for mocked unit tests without $executeRaw
  const existing = await prisma.loginAttempt.findUnique({
    where: { key },
    select: { failures: true, windowStart: true, lockedUntil: true },
  });
  const activeLock =
    existing &&
    (existing as { lockedUntil?: Date | null }).lockedUntil &&
    (existing as { lockedUntil?: Date | null }).lockedUntil!.getTime() > now.getTime()
      ? (existing as { lockedUntil: Date }).lockedUntil
      : null;

  if (activeLock) {
    const retryAfterSec = Math.ceil((activeLock.getTime() - now.getTime()) / 1000);
    throw tooManyRequests(
      `Too many failed sign-in attempts. Please try again in ${retryAfterSec} seconds.`,
      retryAfterSec
    );
  }

  await incrementBucketAtomic(key, windowMs, maxFailures, lockMs, now);
}

/**
 * Atomically reserves an authentication attempt BEFORE reading User or hashing passwords,
 * eliminating concurrent check-then-act password brute-force windows.
 * Call clearLoginFailures() once credentials verify cleanly.
 */
export async function reserveLoginAttempt(
  ip: string,
  email: string,
  now: Date = new Date()
): Promise<void> {
  if (!hasLoginAttemptTable()) return;

  await checkLoginRateLimit(ip, email, now);

  const { ipEmailKey, emailKey, ipKey } = getThrottleKeys(ip, email);
  await reserveBucketAtomic(
    ipEmailKey,
    LOGIN_WINDOW_MS,
    MAX_FAILURES_PER_IP_EMAIL,
    LOGIN_LOCK_MS,
    now
  );
  await reserveBucketAtomic(
    emailKey,
    LOGIN_WINDOW_MS,
    MAX_FAILURES_PER_EMAIL,
    LOGIN_LOCK_MS,
    now
  );
  if (ip !== "unknown") {
    await reserveBucketAtomic(
      ipKey,
      IP_BURST_WINDOW_MS,
      MAX_FAILURES_PER_IP_BURST,
      IP_BURST_LOCK_MS,
      now
    );
  }
}
