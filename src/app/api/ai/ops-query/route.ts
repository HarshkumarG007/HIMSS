import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { aiOpsQuerySchema } from "@/validators/slice15-ai-progression";
import { runNaturalLanguageOpsQuery } from "@/services/ai-assist-service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("ai:ops_assist");
    await assertHospitalFeatureEnabled("ai_ops_agent", { organizationId: actor.organizationId, actorRole: actor.role });
    const parsed = aiOpsQuerySchema.parse(await readJsonBody(request));
    return ok(await runNaturalLanguageOpsQuery(parsed.query, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
