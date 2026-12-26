import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { transitionInsuranceClaimSchema } from "@/validators/revenue-masters";
import { transitionInsuranceClaim } from "@/services/revenue-masters-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("billing:write");
    await assertHospitalFeatureEnabled("revenue_insurance_pmjay", { organizationId: user.organizationId, actorRole: user.role });
    const { id } = await context.params;
    const input = transitionInsuranceClaimSchema.parse(await readJsonBody(request));
    return ok(await transitionInsuranceClaim(id, input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
