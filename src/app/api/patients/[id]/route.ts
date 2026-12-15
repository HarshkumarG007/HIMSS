import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getPatientProfile, updatePatient } from "@/services/patient-service";
import { updatePatientSchema } from "@/validators/patient";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(["ADMIN", "RECEPTION", "DOCTOR"]);
    const { id } = await params;
    const patient = await getPatientProfile(id, actor.role);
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
    await requireRole(["ADMIN", "RECEPTION"]);
    const { id } = await params;
    const body = await request.json();
    const parsed = updatePatientSchema.parse(body);
    const patient = await updatePatient(id, parsed);
    return ok({ patient });
  } catch (error) {
    return handleApiError(error);
  }
}
