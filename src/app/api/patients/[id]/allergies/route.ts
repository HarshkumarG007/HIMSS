import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { listPatientAllergies, recordPatientAllergy } from "@/services/clinical-safety-service";
import { createAllergySchema } from "@/validators/clinical-safety";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("consultations:read");
    const { id } = await context.params;
    const allergies = await listPatientAllergies(id, actor);
    return ok({ allergies });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("allergies:write");
    const { id } = await context.params;
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = createAllergySchema.parse(body);
    const allergy = await recordPatientAllergy(id, input, actor);
    return created({ allergy });
  } catch (error) {
    return handleApiError(error);
  }
}
