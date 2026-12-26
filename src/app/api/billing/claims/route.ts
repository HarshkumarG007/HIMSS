import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createInsuranceClaimSchema } from "@/validators/revenue-masters";
import { createInsuranceClaim, listInsuranceClaims } from "@/services/revenue-masters-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requirePermission("billing:read");
    await assertHospitalFeatureEnabled("revenue_insurance_pmjay", { organizationId: user.organizationId, actorRole: user.role });
    return ok(await listInsuranceClaims(user));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("billing:write");
    await assertHospitalFeatureEnabled("revenue_insurance_pmjay", { organizationId: user.organizationId, actorRole: user.role });
    const input = createInsuranceClaimSchema.parse(await readJsonBody(request));
    return created(await createInsuranceClaim(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
