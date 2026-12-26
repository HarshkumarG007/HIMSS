import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok } from "@/lib/api-response";
import { searchGenericAffordability } from "@/services/affordability-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("pharmacy:read");
    await assertHospitalFeatureEnabled("pharmacy_supply_chain", { organizationId: actor.organizationId, actorRole: actor.role });
    const q = request.nextUrl.searchParams.get("q") ?? "";
    return ok(await searchGenericAffordability(q, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
