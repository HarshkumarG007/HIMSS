import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { enforceActorRateLimit } from "@/lib/rate-limit";
import { exportAuditLogsSnapshot } from "@/services/dashboard-service";
import {
  AUDIT_LEGAL_NOTICE_HEADER,
  AUDIT_LEGAL_NOTICE_VALUE,
  PROTOTYPE_MODE_HEADER,
  PROTOTYPE_MODE_HEADER_VALUE,
} from "@/lib/reality/demo-enforcement";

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
    // Preserve signed snapshot JSON payload verbatim so Ed25519 offline verification stays intact.
    const response = ok(snapshot);
    response.headers.set(PROTOTYPE_MODE_HEADER, PROTOTYPE_MODE_HEADER_VALUE);
    response.headers.set(AUDIT_LEGAL_NOTICE_HEADER, AUDIT_LEGAL_NOTICE_VALUE);
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
