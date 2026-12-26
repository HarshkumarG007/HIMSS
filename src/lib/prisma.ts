import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "./prisma-factory";
import { serviceUnavailable } from "./errors";
import {
  applyTenantContextInTx,
  assertValidTenantContext,
  type TenantContext,
} from "./tenant";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  platformPrisma: PrismaClient | undefined;
  platformPrismaUrl: string | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  createPgPrismaClient(process.env.DATABASE_URL ?? "", {
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

/** Runs an interactive Prisma transaction with cloud-friendly wait/timeout bounds. */
export async function withTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(fn, {
    maxWait: 15000,
    timeout: 25000,
  });
}

/**
 * Runs an interactive Prisma transaction bound strictly to transaction-local PostgreSQL RLS GUCs.
 * Fails closed before opening a DB connection if organizationId/facilityId is missing or invalid.
 * Safe under PgBouncer transaction pooling (`set_config(..., is_local = true)`).
 */
export async function withTenantTransaction<T>(
  ctx: TenantContext,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  const validCtx = assertValidTenantContext(ctx);
  return prisma.$transaction(
    async (tx) => {
      await applyTenantContextInTx(tx, validCtx);
      return fn(tx);
    },
    {
      maxWait: 15000,
      timeout: 25000,
    }
  );
}

/** Convenience wrapper for read queries that still require transaction-local RLS context. */
export async function withTenantRead<T>(
  ctx: TenantContext,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return withTenantTransaction(ctx, fn);
}

/**
 * Dedicated transaction helper for Phase 21 MentalHealthNote restrictive RLS (CH-16, ADR-032).
 * Sets `app.current_doctor_id` (transaction-local `is_local = true`) alongside standard tenant GUCs
 * without mutating existing `withTenantTransaction` call sites.
 */
export async function withMentalHealthTransaction<T>(
  ctx: TenantContext,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  const validCtx = assertValidTenantContext(ctx);
  const doctorId = validCtx.doctorId ?? "";
  return prisma.$transaction(
    async (tx) => {
      await applyTenantContextInTx(tx, validCtx);
      await tx.$queryRaw`SELECT set_config('app.current_doctor_id', ${doctorId}, true)`;
      return fn(tx);
    },
    {
      maxWait: 15000,
      timeout: 25000,
    }
  );
}

/**
 * Returns the dedicated non-clinical `hims_platform` PrismaClient bound to `PLATFORM_DATABASE_URL`.
 * Fails closed in production if `PLATFORM_DATABASE_URL` is absent so platform queries never reuse
 * the hospital `hims_app` connection pool.
 */
export function getPlatformPrisma(): PrismaClient {
  const dedicatedUrl = process.env.PLATFORM_DATABASE_URL?.trim();
  if (dedicatedUrl) {
    if (!globalForPrisma.platformPrisma || globalForPrisma.platformPrismaUrl !== dedicatedUrl) {
      globalForPrisma.platformPrisma = createPgPrismaClient(dedicatedUrl, {
        log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
      });
      globalForPrisma.platformPrismaUrl = dedicatedUrl;
    }
    return globalForPrisma.platformPrisma;
  }

  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "preview") {
    throw serviceUnavailable(
      "PLATFORM_DATABASE_URL must be configured in production/preview for the isolated platform control plane.",
      "PLATFORM_DB_MISCONFIGURED"
    );
  }
  return prisma;
}

/**
 * Isolated transaction helper strictly for the non-clinical Platform Owner Control Plane.
 * Uses the dedicated `hims_platform` client (`PLATFORM_DATABASE_URL`) when configured,
 * sets `app.platform_principal_id`, and explicitly clears ALL hospital tenant GUCs (`''`).
 */
export async function withPlatformTransaction<T>(
  principalId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  if (typeof principalId !== "string" || !/^[a-zA-Z0-9_-]{3,64}$/.test(principalId.trim())) {
    throw new Error("Valid platform principal identifier is required.");
  }
  const cleanId = principalId.trim();
  return getPlatformPrisma().$transaction(
    async (tx) => {
      await tx.$queryRaw`
        SELECT
          set_config('app.platform_principal_id', ${cleanId}, true),
          set_config('app.current_org_id', '', true),
          set_config('app.current_facility_id', '', true),
          set_config('app.current_user_id', '', true),
          set_config('app.current_doctor_id', '', true)
      `;
      return fn(tx);
    },
    {
      maxWait: 15000,
      timeout: 25000,
    }
  );
}
