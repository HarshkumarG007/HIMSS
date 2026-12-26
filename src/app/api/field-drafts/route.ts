import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { submitFieldDraftSchema } from "@/validators/complete-prototype";
import { listFieldDrafts, submitFieldDraft } from "@/services/governance-sync-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("field_drafts:write");
    await assertHospitalFeatureEnabled("low_connectivity_india", { organizationId: actor.organizationId, actorRole: actor.role });
    return ok(await listFieldDrafts(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("field_drafts:write");
    await assertHospitalFeatureEnabled("low_connectivity_india", { organizationId: actor.organizationId, actorRole: actor.role });
    const parsed = submitFieldDraftSchema.parse(await readJsonBody(request));
    return created(await submitFieldDraft(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
