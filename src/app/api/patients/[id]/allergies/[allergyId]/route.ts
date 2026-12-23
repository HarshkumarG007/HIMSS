import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { updatePatientAllergyStatus } from "@/services/clinical-safety-service";
import { updateAllergyStatusSchema } from "@/validators/clinical-safety";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; allergyId: string }> }
) {
  try {
    const actor = await requirePermission("allergies:write");
    const { id, allergyId } = await context.params;
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = updateAllergyStatusSchema.parse(body);
    const allergy = await updatePatientAllergyStatus(id, allergyId, input, actor);
    return ok({ allergy });
  } catch (error) {
    return handleApiError(error);
  }
}
