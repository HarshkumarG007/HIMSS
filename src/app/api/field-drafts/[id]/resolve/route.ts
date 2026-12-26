import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { resolveFieldDraftSchema } from "@/validators/complete-prototype";
import { resolveFieldDraftConflict } from "@/services/governance-sync-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("field_drafts:write");
    await assertHospitalFeatureEnabled("low_connectivity_india", { organizationId: actor.organizationId, actorRole: actor.role });
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid draft identifier");
    const parsed = resolveFieldDraftSchema.parse(await readJsonBody(request));
    return ok(await resolveFieldDraftConflict(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
