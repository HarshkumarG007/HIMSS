import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { revokeRecordShareSchema } from "@/validators/slice17-ecosystem";
import { revokeRecordShareGrant } from "@/services/slice17-ecosystem-service";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("sharing:manage");
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid share grant ID");
    const parsed = revokeRecordShareSchema.parse(await readJsonBody(request));
    return ok(await revokeRecordShareGrant(id, parsed.reason, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
