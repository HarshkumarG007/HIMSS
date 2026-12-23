import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, created, handleApiError, readJsonBody } from "@/lib/api-response";
import { createConsultationAmendment } from "@/services/clinical-safety-service";
import { createConsultationAmendmentSchema } from "@/validators/clinical-safety";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("consultations:amend");
    const { id } = await context.params;
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = createConsultationAmendmentSchema.parse(body);
    const amendment = await createConsultationAmendment(id, input, actor);
    return created({ amendment });
  } catch (error) {
    return handleApiError(error);
  }
}
