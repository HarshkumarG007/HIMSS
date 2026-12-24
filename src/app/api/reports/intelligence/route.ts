import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { enforceActorRateLimit } from "@/lib/rate-limit";
import { getOperationsIntelligence } from "@/services/operations-intelligence-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("reports:read");
    await enforceActorRateLimit(actor.id, "reports_intelligence", 30, 60_000);
    const rawDays = Number(request.nextUrl.searchParams.get("days") ?? "30");
    const windowDays = [7, 30, 90].includes(rawDays) ? rawDays : 30;
    const intelligence = await getOperationsIntelligence(windowDays, actor);
    return ok({ intelligence });
  } catch (error) {
    return handleApiError(error);
  }
}
