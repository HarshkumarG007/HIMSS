import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import {
  getPreventiveTriggersForPatient,
  listCarePlanReviews,
  submitCarePlanReview,
} from "@/services/hic-clinical-service";
import { createCarePlanReviewSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:read");
    const sp = request.nextUrl.searchParams;
    const carePlanId = sp.get("carePlanId") ?? undefined;
    const patientId = sp.get("preventiveForPatientId") ?? undefined;
    const reviews = await listCarePlanReviews(actor, carePlanId);
    const preventiveTriggers = patientId
      ? await getPreventiveTriggersForPatient(actor, patientId, {
          sedentary: sp.get("sedentary") === "true",
          mhScreenRequested: sp.get("mhScreenRequested") === "true",
        })
      : [];
    return ok({ reviews, preventiveTriggers });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:plans_review");
    const body = await readJsonBody(request);
    const parsed = createCarePlanReviewSchema.parse(body);
    const review = await submitCarePlanReview(parsed, actor);
    return created({ review });
  } catch (error) {
    return handleApiError(error);
  }
}
