import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createSurveillanceCaseSchema } from "@/validators/complete-prototype";
import { createSurveillanceCase, listSurveillanceCases } from "@/services/extended-clinical-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("surveillance:manage");
    await assertHospitalFeatureEnabled("population_health_ncd", { organizationId: actor.organizationId, actorRole: actor.role });
    return ok(await listSurveillanceCases(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("surveillance:manage");
    await assertHospitalFeatureEnabled("population_health_ncd", { organizationId: actor.organizationId, actorRole: actor.role });
    const parsed = createSurveillanceCaseSchema.parse(await readJsonBody(request));
    return created(await createSurveillanceCase(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
