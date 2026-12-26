import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "./prisma-factory";
import {
  applyTenantContextInTx,
  assertValidTenantContext,
  type TenantContext,
} from "./tenant";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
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
 * Isolated transaction helper strictly for the non-clinical Platform Owner Control Plane.
 * Sets `app.platform_principal_id` and explicitly clears ALL hospital tenant GUCs (`''`),
 * guaranteeing PostgreSQL RLS returns 0 rows on every hospital/patient/clinical table.
 */
export async function withPlatformTransaction<T>(
  principalId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  if (typeof principalId !== "string" || !/^[a-zA-Z0-9_-]{3,64}$/.test(principalId.trim())) {
    throw new Error("Valid platform principal identifier is required.");
  }
  const cleanId = principalId.trim();
  return prisma.$transaction(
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
