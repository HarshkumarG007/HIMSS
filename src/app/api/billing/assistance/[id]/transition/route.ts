import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { transitionAssistanceSchema } from "@/validators/slice16b-affordability";
import { transitionAssistanceApplication } from "@/services/affordability-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("affordability:manage");
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid assistance application ID");
    const parsed = transitionAssistanceSchema.parse(await readJsonBody(request));
    return ok(await transitionAssistanceApplication(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
