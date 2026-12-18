import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { enforceActorRateLimit } from "@/lib/rate-limit";
import { exportAuditLogsSnapshot } from "@/services/dashboard-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("audit:read");
    await enforceActorRateLimit(actor.id, "audit_export", 10, 60_000);
    const rawLimit = request?.nextUrl?.searchParams.get("limit");
    const parsedLimit = rawLimit !== null ? Number(rawLimit) : undefined;
    const rawCursor = request?.nextUrl?.searchParams.get("cursor") ?? undefined;
    const snapshot = await exportAuditLogsSnapshot(actor, {
      limit:
        parsedLimit !== undefined && Number.isFinite(parsedLimit)
          ? parsedLimit
          : undefined,
      cursor: rawCursor,
    });
    return ok(snapshot);
  } catch (error) {
    return handleApiError(error);
  }
}
