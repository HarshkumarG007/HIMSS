import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import {
  createDietaryAssessment,
  listDietaryAssessments,
} from "@/services/hic-clinical-service";
import { createDietaryAssessmentSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:read");
    const patientId = request.nextUrl.searchParams.get("patientId") ?? undefined;
    const assessments = await listDietaryAssessments(actor, patientId);
    return ok({ assessments });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:plans_write");
    const body = await readJsonBody(request);
    const parsed = createDietaryAssessmentSchema.parse(body);
    const assessment = await createDietaryAssessment(parsed, actor);
    return created({ assessment });
  } catch (error) {
    return handleApiError(error);
  }
}
