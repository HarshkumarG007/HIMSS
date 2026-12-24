import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import {
  listWellnessAssessments,
  recordWellnessAssessment,
} from "@/services/mental-health-service";
import { createWellnessAssessmentSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:mental_health_read");
    const patientId = request.nextUrl.searchParams.get("patientId") ?? undefined;
    const assessments = await listWellnessAssessments(actor, patientId);
    return ok({ assessments });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:mental_health_write");
    const body = await readJsonBody(request);
    const parsed = createWellnessAssessmentSchema.parse(body);
    const assessment = await recordWellnessAssessment(parsed, actor);
    return created({ assessment });
  } catch (error) {
    return handleApiError(error);
  }
}
