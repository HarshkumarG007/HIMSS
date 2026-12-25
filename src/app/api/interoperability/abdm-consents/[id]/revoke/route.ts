import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { revokeAbdmConsentSchema } from "@/validators/slice15-ai-progression";
import { revokeAbdmConsent } from "@/services/progression-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("abdm:consent_manage");
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid consent ID");
    const parsed = revokeAbdmConsentSchema.parse(await readJsonBody(request));
    return ok(await revokeAbdmConsent(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
