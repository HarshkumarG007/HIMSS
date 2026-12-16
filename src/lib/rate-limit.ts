import type { NextRequest } from "next/server";
import { prisma } from "./prisma";
import { tooManyRequests } from "./errors";

const LOGIN_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const LOGIN_LOCK_MS = 5 * 60 * 1000; // 5 minutes cooldown (temporary; never permanent lockout)
const MAX_FAILURES_PER_IP_EMAIL = 5;
const MAX_FAILURES_PER_IP = 20;

export function extractClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp ? realIp.slice(0, 64) : "unknown";
}

function getThrottleKeys(ip: string, email: string) {
  return {
    ipEmailKey: `login:ip_email:${ip}:${email.trim().toLowerCase()}`,
    ipKey: `login:ip:${ip}`,
  };
}

function hasLoginAttemptTable(): boolean {
  return Boolean(
    (prisma as unknown as { loginAttempt?: { findMany?: unknown } }).loginAttempt
      ?.findMany
  );
}

export async function checkLoginRateLimit(
  ip: string,
  email: string,
  now: Date = new Date()
): Promise<void> {
  if (!hasLoginAttemptTable()) return;

  const { ipEmailKey, ipKey } = getThrottleKeys(ip, email);
  const rows = await prisma.loginAttempt.findMany({
    where: { key: { in: [ipEmailKey, ipKey] } },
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

async function incrementBucket(
  key: string,
  maxFailures: number,
  now: Date
): Promise<void> {
  const existing = await prisma.loginAttempt.findUnique({
    where: { key },
    select: { failures: true, windowStart: true },
  });

  const withinWindow =
    existing && now.getTime() - existing.windowStart.getTime() <= LOGIN_WINDOW_MS;
  const nextFailures = withinWindow ? existing.failures + 1 : 1;
  const nextWindowStart = withinWindow ? existing.windowStart : now;
  const lockedUntil =
    nextFailures >= maxFailures
      ? new Date(now.getTime() + LOGIN_LOCK_MS)
      : null;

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
  const { ipEmailKey, ipKey } = getThrottleKeys(ip, email);
  await Promise.all([
    incrementBucket(ipEmailKey, MAX_FAILURES_PER_IP_EMAIL, now),
    incrementBucket(ipKey, MAX_FAILURES_PER_IP, now),
  ]);
}

export async function clearLoginFailures(
  ip: string,
  email: string
): Promise<void> {
  if (!hasLoginAttemptTable()) return;
  const { ipEmailKey } = getThrottleKeys(ip, email);
  await prisma.loginAttempt.deleteMany({
    where: { key: ipEmailKey },
  });
}
