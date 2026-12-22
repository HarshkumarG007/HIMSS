import type { PrismaClient } from "@/generated/prisma/client";
import {
  createPgPrismaClient,
  type CreatePgPrismaClientOptions,
} from "@/lib/prisma-factory";
import { parseDatabaseHostname } from "@/lib/db-safety";

const SAFE_PG_TEST_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "postgres",
  "ep-curly-heart-avdlu9j0-pooler.c-11.us-east-1.aws.neon.tech",
  "ep-curly-heart-avdlu9j0.c-11.us-east-1.aws.neon.tech",
  "ep-aged-grass-aveynaz0-pooler.c-11.us-east-1.aws.neon.tech",
  "ep-aged-grass-aveynaz0.c-11.us-east-1.aws.neon.tech",
]);

export function assertSafePgTestDatabaseUrl(): string {
  const url = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL || "";
  if (!url) {
    throw new Error("PG_TEST_DATABASE_URL or DATABASE_URL is required for real PostgreSQL tests.");
  }

  const host = parseDatabaseHostname(url);
  if (!SAFE_PG_TEST_HOSTS.has(host)) {
    throw new Error(
      `SAFETY ABORT: Refusing to run real PostgreSQL tests against unrecognized/production host "${host}". Point DATABASE_URL to audit-staging (direct endpoint) or local Postgres.`
    );
  }

  // Ensure service transactions and test clients share fail-fast PG pool settings:
  // max: 24 belt headroom (in-tx bill reads keep actual burst demand < 16) + 5s connect timeout to fail starvation fast.
  process.env.DATABASE_URL = url;
  process.env.HIMSS_PG_POOL_MAX = "24";
  process.env.HIMSS_PG_CONNECTION_TIMEOUT_MS = "5000";
  return host;
}

export function createTestPrismaClient(
  options?: CreatePgPrismaClientOptions
): PrismaClient {
  const url = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL || "";
  return createPgPrismaClient(url, {
    max: 24,
    connectionTimeoutMillis: 5_000,
    ...options,
  });
}

/**
 * Returns YYYY-MM-DD for `daysAhead` days after today in the given IANA timezone (default Asia/Kolkata).
 * Keeps real PostgreSQL test fixtures permanently in the future and free of calendar-expiry failures.
 */
export function futureLocalDate(
  daysAhead: number,
  timeZone = "Asia/Kolkata"
): string {
  const target = new Date(Date.now() + daysAhead * 24 * 60 * 60_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(target);
}

/**
 * Builds a future IST-aligned slot window whose `serviceDateLocal` matches `startAt` and `endAt`
 * in Asia/Kolkata (+05:30), preventing both calendar expiry and midnight-IST date mismatch.
 */
export function futureSlotWindow(
  daysAhead: number,
  istHour: number,
  istMinute = 0,
  durationMinutes = 30
): { serviceDateLocal: string; startAt: Date; endAt: Date } {
  const serviceDateLocal = futureLocalDate(daysAhead, "Asia/Kolkata");
  const hh = String(istHour).padStart(2, "0");
  const mm = String(istMinute).padStart(2, "0");
  const startAt = new Date(`${serviceDateLocal}T${hh}:${mm}:00+05:30`);
  const endAt = new Date(startAt.getTime() + durationMinutes * 60_000);
  return { serviceDateLocal, startAt, endAt };
}

/**
 * Deterministic concurrency barrier: waits until all N tasks reach the ready point
 * before releasing them simultaneously on the next microtask tick.
 */
export async function runWithBarrier<T>(
  tasks: Array<() => Promise<T>>
): Promise<PromiseSettledResult<T>[]> {
  let arrived = 0;
  let releaseAll!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseAll = resolve;
  });

  return Promise.allSettled(
    tasks.map(async (task) => {
      arrived += 1;
      if (arrived === tasks.length) {
        releaseAll();
      } else {
        await gate;
      }
      return task();
    })
  );
}
