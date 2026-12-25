import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { decideBreakGlassSchema } from "@/validators/complete-prototype";
import { decideBreakGlassRequest } from "@/services/governance-sync-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("hic:mh_grant_manage");
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid break-glass request identifier");
    const parsed = decideBreakGlassSchema.parse(await readJsonBody(request));
    return ok(await decideBreakGlassRequest(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
