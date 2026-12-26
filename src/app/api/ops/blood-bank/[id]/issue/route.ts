import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { issueBloodUnitSchema } from "@/validators/hospital-ops";
import { issueBloodUnit } from "@/services/hospital-ops-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("wards:manage");
    await assertHospitalFeatureEnabled("hospital_resource_exchange", { organizationId: user.organizationId, actorRole: user.role });
    const { id } = await context.params;
    const input = issueBloodUnitSchema.parse(await readJsonBody(request));
    return ok(await issueBloodUnit(id, input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
