import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createBloodDonorSchema } from "@/validators/slice17-ecosystem";
import { createBloodDonor, listBloodDonors } from "@/services/slice17-ecosystem-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("coordination:registry_manage");
    await assertHospitalFeatureEnabled("hospital_resource_exchange", { organizationId: actor.organizationId, actorRole: actor.role });
    return ok(await listBloodDonors(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("coordination:registry_manage");
    await assertHospitalFeatureEnabled("hospital_resource_exchange", { organizationId: actor.organizationId, actorRole: actor.role });
    const parsed = createBloodDonorSchema.parse(await readJsonBody(request));
    return created(await createBloodDonor(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
