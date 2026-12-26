import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { aiSafetyBriefSchema } from "@/validators/slice15-ai-progression";
import { generatePatientSafetyBrief } from "@/services/ai-assist-service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("ai:clinical_assist");
    await assertHospitalFeatureEnabled("clinical_knowledge_engine", { organizationId: actor.organizationId, actorRole: actor.role });
    const parsed = aiSafetyBriefSchema.parse(await readJsonBody(request));
    return ok(await generatePatientSafetyBrief(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
