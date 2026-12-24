import type { NextRequest } from "next/server";
import { prisma } from "./prisma";
import { serviceUnavailable, tooManyRequests } from "./errors";

export const LOGIN_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const LOGIN_LOCK_MS = 5 * 60 * 1000; // 5 minutes cooldown (never permanent lockout)
export const MAX_FAILURES_PER_IP_EMAIL = 5;
export const MAX_FAILURES_PER_EMAIL = 10;
// Require failures from at least 2 distinct IPs before locking an account globally,
// preventing a single attacker IP from causing a global account lockout DoS.
export const MIN_DISTINCT_IPS_FOR_EMAIL_LOCK = 2;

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

function escapeLikePattern(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

/**
 * Resolves the client IP using strictly trusted platform proxy headers:
 * - On Vercel (`VERCEL=1` or `TRUST_PROXY_PLATFORM=vercel`), trusts `x-vercel-forwarded-for` exclusively.
 * - When `TRUSTED_IP_HEADER` is explicitly configured, trusts only that header.
 * - Otherwise accepts `x-vercel-forwarded-for` or `x-real-ip`, falling back to the
 *   rightmost valid entry of `x-forwarded-for` (never blindly trusting `cf-connecting-ip`).
 */
export function extractClientIp(request: NextRequest): string {
  const isVercel =
    process.env.VERCEL === "1" ||
    process.env.TRUST_PROXY_PLATFORM === "vercel";

  if (isVercel) {
    const first = request.headers
      .get("x-vercel-forwarded-for")
      ?.split(",")[0];
    return sanitizeIpCandidate(first) ?? "unknown";
  }

  const configuredHeader = process.env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (configuredHeader) {
    const val = request.headers.get(configuredHeader);
    const parts = val
      ?.split(",")
      .map((part) => sanitizeIpCandidate(part))
      .filter((part): part is string => Boolean(part));
    return parts && parts.length > 0 ? parts[parts.length - 1] : "unknown";
  }

  // Fail closed against spoofed proxy headers when no trusted edge platform is configured.
  // Allow explicit rightmost X-Forwarded-For only if TRUST_X_FORWARDED_FOR=true.
  if (process.env.TRUST_X_FORWARDED_FOR === "true") {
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

/**
 * Fail-closed guard for production IP-keyed rate limiting (E-H04).
 * Prevents collapsing unauthenticated traffic into a single global `"unknown"` bucket
 * or skipping `ipKey` burst throttling when proxy IP headers are misconfigured in production.
 */
export function assertClientIpForRateLimit(ip: string): void {
  if (ip === "unknown" && process.env.NODE_ENV === "production") {
    throw serviceUnavailable(
      "Trusted client IP header is not configured for production rate limiting",
      "PROXY_IP_NOT_CONFIGURED"
    );
  }
}

export async function checkLoginRateLimit(
  ip: string,
  email: string,
  now: Date = new Date()
): Promise<void> {
  assertClientIpForRateLimit(ip);
  if (!hasLoginAttemptTable()) return;

  // Bounded opportunistic garbage collection on expired buckets
  if (Math.random() < 0.05) {
    void pruneExpiredLoginAttempts(now);
  }

  const { ipEmailKey, emailKey, ipKey } = getThrottleKeys(ip, email);
  const keys = [ipEmailKey, emailKey, ipKey];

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

interface BucketOptions {
  emailLikePattern?: string;
  emailSuffix?: string;
  minDistinctIps?: number;
  rateLimitSubject?: "login" | "requests";
}

function buildRateLimitMessage(
  retryAfterSec: number,
  subject: "login" | "requests" = "login"
): string {
  if (subject === "requests") {
    return `Rate limit exceeded. Please try again in ${retryAfterSec} seconds.`;
  }
  return `Too many failed sign-in attempts. Please try again in ${retryAfterSec} seconds.`;
}

async function incrementBucketAtomic(
  key: string,
  windowMs: number,
  maxFailures: number,
  lockMs: number,
  now: Date,
  options?: BucketOptions
): Promise<void> {
  const windowCutoff = new Date(now.getTime() - windowMs);
  const lockUntilDate = new Date(now.getTime() + lockMs);
  const initialLockedUntil = maxFailures <= 1 && !options?.emailLikePattern ? lockUntilDate : null;
  const hasDistinctFilter = Boolean(
    options?.emailLikePattern && options.minDistinctIps
  );
  const emailLikePattern = options?.emailLikePattern ?? "";
  const minDistinctIps = options?.minDistinctIps ?? 1;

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
          AND (
            ${!hasDistinctFilter}::boolean
            OR (
              SELECT COUNT(*)
              FROM "LoginAttempt" AS "la_ip"
              WHERE "la_ip"."key" LIKE ${emailLikePattern} ESCAPE '\\'
                AND "la_ip"."windowStart" >= ${windowCutoff}::timestamp(3)
            ) >= ${minDistinctIps}::integer
          )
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
  let allowLock = true;
  if (hasDistinctFilter && options?.emailSuffix) {
    const ipRows = await prisma.loginAttempt.findMany({
      where: {
        key: {
          startsWith: "login:ip_email:",
          endsWith: `:${options.emailSuffix}`,
        },
        windowStart: { gte: windowCutoff },
      },
      select: { key: true },
    });
    allowLock = ipRows.length >= minDistinctIps;
  }
  const lockedUntil = nextFailures >= maxFailures && allowLock ? lockUntilDate : null;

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
  assertClientIpForRateLimit(ip);
  if (!hasLoginAttemptTable()) return;
  const cleanEmail = email.trim().toLowerCase();
  const { ipEmailKey, emailKey, ipKey } = getThrottleKeys(ip, email);

  // Record (ip, email) first so the account-wide distinct-IP check sees the current IP.
  await incrementBucketAtomic(
    ipEmailKey,
    LOGIN_WINDOW_MS,
    MAX_FAILURES_PER_IP_EMAIL,
    LOGIN_LOCK_MS,
    now
  );

  await Promise.all([
    incrementBucketAtomic(
      emailKey,
      LOGIN_WINDOW_MS,
      MAX_FAILURES_PER_EMAIL,
      LOGIN_LOCK_MS,
      now,
      {
        emailLikePattern: `login:ip_email:%:${escapeLikePattern(cleanEmail)}`,
        emailSuffix: cleanEmail,
        minDistinctIps: MIN_DISTINCT_IPS_FOR_EMAIL_LOCK,
      }
    ),
    incrementBucketAtomic(
      ipKey,
      IP_BURST_WINDOW_MS,
      MAX_FAILURES_PER_IP_BURST,
      IP_BURST_LOCK_MS,
      now
    ),
  ]);
}

export async function clearLoginFailures(
  ip: string,
  email: string
): Promise<void> {
  if (!hasLoginAttemptTable()) return;
  const { ipEmailKey } = getThrottleKeys(ip, email);

  // Only clear the caller's own (ip, email) bucket: a single valid login must NOT wipe
  // global distributed brute-force counters on `emailKey` or clear a shared `ipKey` burst lock.
  await prisma.loginAttempt.deleteMany({
    where: { key: ipEmailKey },
  });
}

/**
 * Track 3 P3 (F-07): Refunds ONLY the caller's own pre-auth reservation slot on `emailKey`
 * after FULL authentication succeeds (password when no MFA, or after MFA completion).
 * Never lifts an active global lock and never wipes failed attempts from other IPs.
 */
export async function refundLoginEmailReservation(
  email: string,
  now: Date = new Date()
): Promise<void> {
  if (!hasLoginAttemptTable() || !hasAtomicExecuteRaw()) return;
  const { emailKey } = getThrottleKeys("0.0.0.0", email);
  // Single atomic CTE: decrements only caller's reservation on an unlocked bucket and removes
  // the row only when count reaches <= 0 (never wipes prior failures from other IPs).
  await prisma.$executeRaw`
    WITH updated AS (
      UPDATE "LoginAttempt"
      SET "failures" = "failures" - 1,
          "updatedAt" = ${now}::timestamp(3)
      WHERE "key" = ${emailKey}
        AND "failures" >= 1
        AND ("lockedUntil" IS NULL OR "lockedUntil" <= ${now}::timestamp(3))
      RETURNING "key", "failures"
    )
    DELETE FROM "LoginAttempt" la
    USING updated u
    WHERE la."key" = u."key"
      AND u."failures" <= 0
      AND la."failures" <= 0
      AND (la."lockedUntil" IS NULL OR la."lockedUntil" <= ${now}::timestamp(3))
  `;
}

async function reserveBucketAtomic(
  key: string,
  windowMs: number,
  maxFailures: number,
  lockMs: number,
  now: Date,
  options?: BucketOptions
): Promise<void> {
  const windowCutoff = new Date(now.getTime() - windowMs);
  const lockUntilDate = new Date(now.getTime() + lockMs);
  const initialLockedUntil = maxFailures <= 1 && !options?.emailLikePattern ? lockUntilDate : null;
  const hasDistinctFilter = Boolean(
    options?.emailLikePattern && options.minDistinctIps
  );
  const emailLikePattern = options?.emailLikePattern ?? "";
  const minDistinctIps = options?.minDistinctIps ?? 1;
  const subject = options?.rateLimitSubject ?? "login";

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
          AND (
            ${!hasDistinctFilter}::boolean
            OR (
              SELECT COUNT(*)
              FROM "LoginAttempt" AS "la_ip"
              WHERE "la_ip"."key" LIKE ${emailLikePattern} ESCAPE '\\'
                AND "la_ip"."windowStart" >= ${windowCutoff}::timestamp(3)
            ) >= ${minDistinctIps}::integer
          )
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
      throw tooManyRequests(buildRateLimitMessage(retryAfterSec, subject), retryAfterSec);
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
    throw tooManyRequests(buildRateLimitMessage(retryAfterSec, subject), retryAfterSec);
  }

  await incrementBucketAtomic(key, windowMs, maxFailures, lockMs, now, options);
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

  const cleanEmail = email.trim().toLowerCase();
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
    now,
    {
      emailLikePattern: `login:ip_email:%:${escapeLikePattern(cleanEmail)}`,
      emailSuffix: cleanEmail,
      minDistinctIps: MIN_DISTINCT_IPS_FOR_EMAIL_LOCK,
    }
  );
  await reserveBucketAtomic(
    ipKey,
    IP_BURST_WINDOW_MS,
    MAX_FAILURES_PER_IP_BURST,
    IP_BURST_LOCK_MS,
    now
  );
}

/**
 * Reusable atomic multi-bucket rate limiter backed by `LoginAttempt` (Track 3.6 / F-01).
 * Increments every bucket atomically and throws 429 when any bucket exceeds `limit` within `windowMs`.
 */
export async function enforceRateLimitBuckets(
  buckets: Array<{ key: string; limit: number }>,
  windowMs: number,
  errorMessage: string,
  now: Date = new Date()
): Promise<void> {
  if (!hasLoginAttemptTable() || typeof prisma.$queryRaw !== "function") {
    return;
  }
  const windowCutoff = new Date(now.getTime() - windowMs);
  for (const bucket of buckets) {
    const rows = await prisma.$queryRaw<Array<{ failures: number }>>`
      INSERT INTO "LoginAttempt" ("key", "failures", "windowStart", "lockedUntil", "updatedAt")
      VALUES (${bucket.key}, 1, ${now}::timestamp(3), NULL, ${now}::timestamp(3))
      ON CONFLICT ("key") DO UPDATE SET
        "failures" = CASE
          WHEN "LoginAttempt"."windowStart" < ${windowCutoff}::timestamp(3) THEN 1
          ELSE "LoginAttempt"."failures" + 1
        END,
        "windowStart" = CASE
          WHEN "LoginAttempt"."windowStart" < ${windowCutoff}::timestamp(3) THEN ${now}::timestamp(3)
          ELSE "LoginAttempt"."windowStart"
        END,
        "updatedAt" = ${now}::timestamp(3)
      RETURNING "failures"
    `;
    const attempts = Number(rows[0]?.failures ?? 0);
    if (attempts > bucket.limit) {
      throw tooManyRequests(errorMessage, Math.ceil(windowMs / 1000));
    }
  }
}

/** Rejects with 429 if an existing failure bucket has already reached `limit` inside `windowMs`. */
export async function checkRateLimitBucket(
  key: string,
  limit: number,
  windowMs: number,
  errorMessage: string,
  now: Date = new Date()
): Promise<void> {
  if (!hasLoginAttemptTable()) return;
  const existing = await prisma.loginAttempt.findUnique({
    where: { key },
    select: { failures: true, windowStart: true },
  });
  if (!existing) return;
  const windowCutoff = now.getTime() - windowMs;
  if (existing.windowStart.getTime() >= windowCutoff && existing.failures >= limit) {
    throw tooManyRequests(errorMessage, Math.ceil(windowMs / 1000));
  }
}

export async function clearRateLimitBucket(key: string): Promise<void> {
  if (!hasLoginAttemptTable()) return;
  await prisma.loginAttempt.deleteMany({ where: { key } });
}

/**
 * Enforces an IP-keyed rate limit for unauthenticated public routes.
 * Fails closed (`503 PROXY_IP_NOT_CONFIGURED`) in production when client IP cannot be verified.
 */
export async function enforceClientIpRateLimit(
  ip: string,
  scope: string,
  maxRequests: number,
  windowMs: number,
  now: Date = new Date()
): Promise<void> {
  assertClientIpForRateLimit(ip);
  await enforceActorRateLimit(ip, scope, maxRequests, windowMs, now);
}

/**
 * Enforces a PostgreSQL-backed per-actor rate limit on expensive authenticated routes
 * (e.g., audit exports, operations reports) reusing the existing `LoginAttempt` bucket table.
 */
export async function enforceActorRateLimit(
  actorId: string,
  scope: string,
  maxRequests: number,
  windowMs: number,
  now: Date = new Date()
): Promise<void> {
  if (!hasLoginAttemptTable()) return;

  if (Math.random() < 0.02) {
    void pruneExpiredLoginAttempts(now);
  }

  await reserveBucketAtomic(
    `rl:${scope}:${actorId}`,
    windowMs,
    maxRequests,
    windowMs,
    now,
    { rateLimitSubject: "requests" }
  );
}
