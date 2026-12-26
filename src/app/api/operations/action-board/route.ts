import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok } from "@/lib/api-response";
import { getProactiveActionBoard } from "@/services/emergency-ops-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("reports:read");
    await assertHospitalFeatureEnabled("smart_hospital_ops", { organizationId: actor.organizationId, actorRole: actor.role });
    return ok(await getProactiveActionBoard(actor));
  } catch (error) {
    return handleApiError(error);
  }
}
