import type { NextRequest } from "next/server";
import type { CareReferralStatus } from "@/generated/prisma/client";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { createCareReferral, listCareReferrals } from "@/services/hic-service";
import { createCareReferralSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

const ALLOWED_STATUSES = new Set<CareReferralStatus>([
  "OPEN",
  "COMPLETED",
  "DECLINED",
  "EXEMPTED",
  "SERVICE_UNAVAILABLE",
]);

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:read");
    const patientId = request.nextUrl.searchParams.get("patientId") ?? undefined;
    const rawStatus = request.nextUrl.searchParams.get("status");
    let status: CareReferralStatus | undefined;
    if (rawStatus !== null) {
      if (!ALLOWED_STATUSES.has(rawStatus as CareReferralStatus)) {
        throw badRequest("Invalid referral status filter");
      }
      status = rawStatus as CareReferralStatus;
    }
    const referrals = await listCareReferrals(actor, { patientId, status });
    return ok({ referrals });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:referrals_manage");
    const body = await readJsonBody(request);
    const parsed = createCareReferralSchema.parse(body);
    const referral = await createCareReferral(parsed, actor);
    return created({ referral });
  } catch (error) {
    return handleApiError(error);
  }
}
