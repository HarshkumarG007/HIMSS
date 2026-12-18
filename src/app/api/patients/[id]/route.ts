import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { getPatientProfile, updatePatient } from "@/services/patient-service";
import { updatePatientSchema } from "@/validators/patient";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("patients:read");
    const { id } = await params;
    const patient = await getPatientProfile(id, actor);
    return ok({ patient });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("patients:write");
    const { id } = await params;
    const body = await readJsonBody(request);
    const parsed = updatePatientSchema.parse(body);
    const patient = await updatePatient(id, parsed, actor);
    return ok({ patient });
  } catch (error) {
    return handleApiError(error);
  }
}
