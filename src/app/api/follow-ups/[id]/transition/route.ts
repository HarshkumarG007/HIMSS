import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { transitionFollowUpSchema } from "@/validators/slice15-ai-progression";
import { transitionFollowUp } from "@/services/progression-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("followups:manage");
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid follow-up ID");
    const parsed = transitionFollowUpSchema.parse(await readJsonBody(request));
    return ok(await transitionFollowUp(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
