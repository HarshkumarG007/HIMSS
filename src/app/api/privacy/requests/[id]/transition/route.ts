import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { transitionDpdpRequestSchema } from "@/validators/complete-prototype";
import { transitionDpdpRequest } from "@/services/governance-sync-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("dpdp:requests_manage");
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid DPDP request identifier");
    const parsed = transitionDpdpRequestSchema.parse(await readJsonBody(request));
    return ok(await transitionDpdpRequest(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
