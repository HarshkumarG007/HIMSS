import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { listAuditLogs } from "@/services/dashboard-service";
import { parseListPagination } from "@/validators/common";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("audit:read");
    const pagination = request?.nextUrl
      ? parseListPagination(request.nextUrl.searchParams, 100)
      : undefined;
    const logs = await listAuditLogs(actor, pagination);
    return ok({ logs });
  } catch (error) {
    return handleApiError(error);
  }
}
