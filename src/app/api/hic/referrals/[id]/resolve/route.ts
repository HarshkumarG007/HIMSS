import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { resolveCareReferral } from "@/services/hic-service";
import { resolveCareReferralSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("hic:referrals_manage");
    const { id } = await context.params;
    const body = await readJsonBody(request);
    const parsed = resolveCareReferralSchema.parse(body);
    const referral = await resolveCareReferral(id, parsed, actor);
    return ok({ referral });
  } catch (error) {
    return handleApiError(error);
  }
}
