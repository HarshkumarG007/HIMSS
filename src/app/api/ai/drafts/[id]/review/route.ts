import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { aiDraftReviewDecisionSchema } from "@/validators/slice15-ai-progression";
import { reviewAiDraft } from "@/services/ai-assist-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("ai:clinical_assist");
    await assertHospitalFeatureEnabled("ai_documentation_copilot", { organizationId: actor.organizationId, actorRole: actor.role });
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid draft ID");
    const parsed = aiDraftReviewDecisionSchema.parse(await readJsonBody(request));
    return ok(await reviewAiDraft(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
