import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok } from "@/lib/api-response";
import { getOperationalAiForecast } from "@/services/ai-assist-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("ai:ops_assist");
    await assertHospitalFeatureEnabled("ai_ops_agent", { organizationId: actor.organizationId, actorRole: actor.role });
    const days = Number(request.nextUrl.searchParams.get("days") ?? "30");
    return ok(await getOperationalAiForecast(Number.isFinite(days) ? days : 30, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
