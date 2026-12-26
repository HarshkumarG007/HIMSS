import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { transitionEmergencyTransferSchema } from "@/validators/slice16b-emergency-ops";
import { transitionEmergencyTransfer } from "@/services/emergency-ops-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("emergency:transfer_manage");
    await assertHospitalFeatureEnabled("emergency_disaster_coord", { organizationId: actor.organizationId, actorRole: actor.role });
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid emergency transfer ID");
    const parsed = transitionEmergencyTransferSchema.parse(await readJsonBody(request));
    return ok(await transitionEmergencyTransfer(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
