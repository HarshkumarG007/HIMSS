import type { Prisma } from "@/generated/prisma/client";
import { forbidden } from "./errors";

/**
 * Explicit constants used ONLY by seed/demo baselines and test fixtures.
 * Never used as an implicit runtime fallback — missing tenant context always fails closed.
 */
export const DEFAULT_ORG_ID = "org_default";
export const DEFAULT_FACILITY_ID = "fac_default";
export const DEFAULT_DEPARTMENT_ID = "dep_general";

const TENANT_ID_PATTERN = /^[a-zA-Z0-9_-]{3,64}$/;

export interface TenantContext {
  organizationId: string;
  facilityId: string;
  departmentId?: string | null;
  userId?: string | null;
  doctorId?: string | null;
}

export function isValidTenantId(value: unknown): value is string {
  return typeof value === "string" && TENANT_ID_PATTERN.test(value.trim());
}

/**
 * Strictly validates that both organizationId and facilityId are present and well-formed.
 * Fails closed with 403 FORBIDDEN on any missing, empty, or malformed identifier.
 */
export function assertValidTenantContext(
  ctx: Partial<TenantContext> | null | undefined
): TenantContext {
  if (!ctx || !isValidTenantId(ctx.organizationId) || !isValidTenantId(ctx.facilityId)) {
    throw forbidden("Valid organization and facility context is required");
  }
  const organizationId = ctx.organizationId.trim();
  const facilityId = ctx.facilityId.trim();
  const userId =
    typeof ctx.userId === "string" && ctx.userId.trim().length > 0
      ? ctx.userId.trim()
      : null;
  const departmentId =
    typeof ctx.departmentId === "string" && ctx.departmentId.trim().length > 0
      ? ctx.departmentId.trim()
      : null;

  const doctorId =
    typeof ctx.doctorId === "string" && ctx.doctorId.trim().length > 0
      ? ctx.doctorId.trim()
      : undefined;
  if (doctorId !== undefined && !isValidTenantId(doctorId)) {
    throw forbidden("Valid practitioner context identifier is required");
  }

  return {
    organizationId,
    facilityId,
    departmentId,
    userId,
    ...(doctorId ? { doctorId } : {}),
  };
}

/**
 * Extracts and validates the active tenant context from an authenticated actor.
 * Never defaults to `org_default` or `fac_default`.
 */
export function requireTenantContext(actor: {
  id: string;
  organizationId?: string | null;
  facilityId?: string | null;
  departmentId?: string | null;
  doctorId?: string | null;
}): TenantContext {
  return assertValidTenantContext({
    organizationId: actor.organizationId ?? undefined,
    facilityId: actor.facilityId ?? undefined,
    departmentId: actor.departmentId ?? null,
    userId: actor.id,
    ...(actor.doctorId ? { doctorId: actor.doctorId } : {}),
  });
}

type RawQueryTx = Prisma.TransactionClient & {
  $queryRaw?: (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
};

/**
 * Applies transaction-local PostgreSQL GUCs (`is_local = true`) for RLS enforcement.
 * Guaranteed to reset automatically on COMMIT or ROLLBACK under PgBouncer transaction pooling.
 */
export async function applyTenantContextInTx(
  tx: Prisma.TransactionClient,
  ctx: TenantContext
): Promise<void> {
  const valid = assertValidTenantContext(ctx);
  const client = tx as RawQueryTx;
  if (typeof client.$queryRaw !== "function") {
    return;
  }
  await client.$queryRaw`
    SELECT
      set_config('app.current_org_id', ${valid.organizationId}, true),
      set_config('app.current_facility_id', ${valid.facilityId}, true),
      set_config('app.current_user_id', ${valid.userId ?? ""}, true),
      set_config('app.platform_principal_id', '', true)
  `;
}
