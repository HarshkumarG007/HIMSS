import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok } from "@/lib/api-response";
import { getPatientSafetySummary } from "@/services/safety-summary-service";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("consultations:read");
    await assertHospitalFeatureEnabled("clinical_safety_engine", { organizationId: actor.organizationId, actorRole: actor.role });
    const { id } = await context.params;
    const summary = await getPatientSafetySummary(id, actor);
    return ok({ summary });
  } catch (error) {
    return handleApiError(error);
  }
}
