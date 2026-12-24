import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { listStalledReferralsReport } from "@/services/hic-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:read");
    const rawHours = Number(request.nextUrl.searchParams.get("hours") ?? "24");
    const hours = Number.isFinite(rawHours) ? Math.min(Math.max(Math.trunc(rawHours), 1), 720) : 24;
    const report = await listStalledReferralsReport(actor, hours);
    return ok(report);
  } catch (error) {
    return handleApiError(error);
  }
}
