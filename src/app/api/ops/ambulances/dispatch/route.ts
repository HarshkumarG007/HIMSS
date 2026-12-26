import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, readJsonBody } from "@/lib/api-response";
import { dispatchAmbulanceSchema } from "@/validators/hospital-ops";
import { dispatchAmbulance } from "@/services/hospital-ops-service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("wards:manage");
    await assertHospitalFeatureEnabled("hospital_resource_exchange", { organizationId: user.organizationId, actorRole: user.role });
    const input = dispatchAmbulanceSchema.parse(await readJsonBody(request));
    return created(await dispatchAmbulance(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
