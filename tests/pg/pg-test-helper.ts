import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { parseDatabaseHostname } from "@/lib/db-safety";

const SAFE_PG_TEST_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "postgres",
  "ep-curly-heart-avdlu9j0-pooler.c-11.us-east-1.aws.neon.tech",
  "ep-curly-heart-avdlu9j0.c-11.us-east-1.aws.neon.tech",
]);

export function assertSafePgTestDatabaseUrl(): string {
  const url = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL || "";
  if (!url) {
    throw new Error("PG_TEST_DATABASE_URL or DATABASE_URL is required for real PostgreSQL tests.");
  }

  const host = parseDatabaseHostname(url);
  if (!SAFE_PG_TEST_HOSTS.has(host)) {
    throw new Error(
      `SAFETY ABORT: Refusing to run real PostgreSQL tests against unrecognized/production host "${host}". Point DATABASE_URL to audit-staging or local Postgres.`
    );
  }

  // Ensure process.env.DATABASE_URL uses the validated URL for PrismaClient in services
  process.env.DATABASE_URL = url;
  return host;
}

export function createTestPrismaClient(): PrismaClient {
  const url = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL || "";
  return createPgPrismaClient(url);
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
