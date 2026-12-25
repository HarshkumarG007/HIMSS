import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createRuralReferralSchema } from "@/validators/slice17-ecosystem";
import { createRuralReferral, listRuralReferrals } from "@/services/slice17-ecosystem-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("rural:referrals_manage");
    return ok(await listRuralReferrals(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("rural:referrals_manage");
    const parsed = createRuralReferralSchema.parse(await readJsonBody(request));
    const res = await createRuralReferral(parsed, actor);
    return res.idempotentReplay ? ok(res) : created(res);
  } catch (error) {
    return handleApiError(error);
  }
}
