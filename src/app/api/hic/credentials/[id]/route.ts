import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { updateCredentialStatus } from "@/services/hic-service";
import { updateCredentialStatusSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("hic:credentials_manage");
    const { id } = await context.params;
    const body = await readJsonBody(request);
    const parsed = updateCredentialStatusSchema.parse(body);
    const credential = await updateCredentialStatus(id, parsed, actor);
    return ok({ credential });
  } catch (error) {
    return handleApiError(error);
  }
}
