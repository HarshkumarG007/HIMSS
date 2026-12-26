import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createBloodUnitSchema } from "@/validators/hospital-ops";
import { createBloodUnit, listBloodUnits } from "@/services/hospital-ops-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requirePermission("wards:read");
    await assertHospitalFeatureEnabled("hospital_resource_exchange", { organizationId: user.organizationId, actorRole: user.role });
    return ok(await listBloodUnits(user));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("wards:manage");
    await assertHospitalFeatureEnabled("hospital_resource_exchange", { organizationId: user.organizationId, actorRole: user.role });
    const input = createBloodUnitSchema.parse(await readJsonBody(request));
    return created(await createBloodUnit(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
