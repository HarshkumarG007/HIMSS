import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { transitionRuralReferralSchema } from "@/validators/slice17-ecosystem";
import { transitionRuralReferral } from "@/services/slice17-ecosystem-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("rural:referrals_manage");
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid rural referral ID");
    const parsed = transitionRuralReferralSchema.parse(await readJsonBody(request));
    return ok(await transitionRuralReferral(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
