import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createAbdmConsentSchema } from "@/validators/slice15-ai-progression";
import { createAbdmConsent, listAbdmConsents } from "@/services/progression-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("abdm:consent_manage");
    await assertHospitalFeatureEnabled("abdm_fhir_interoperability", { organizationId: actor.organizationId, actorRole: actor.role });
    return ok(await listAbdmConsents(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("abdm:consent_manage");
    await assertHospitalFeatureEnabled("abdm_fhir_interoperability", { organizationId: actor.organizationId, actorRole: actor.role });
    const parsed = createAbdmConsentSchema.parse(await readJsonBody(request));
    return created(await createAbdmConsent(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
