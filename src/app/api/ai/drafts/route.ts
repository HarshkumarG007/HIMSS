import { requireAuth } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok } from "@/lib/api-response";
import { listAiDraftReviews } from "@/services/ai-assist-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireAuth();
    await assertHospitalFeatureEnabled("ai_documentation_copilot", { organizationId: actor.organizationId, actorRole: actor.role });
    return ok(await listAiDraftReviews(actor));
  } catch (error) {
    return handleApiError(error);
  }
}
