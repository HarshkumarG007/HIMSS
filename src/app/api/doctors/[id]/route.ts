import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { updateDoctor } from "@/services/doctor-service";
import { updateDoctorSchema } from "@/validators/doctor";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("doctors:manage");
    const { id } = await params;
    const body = await readJsonBody(request);
    const parsed = updateDoctorSchema.parse(body);
    const doctor = await updateDoctor(id, parsed, actor);
    return ok({ doctor });
  } catch (error) {
    return handleApiError(error);
  }
}
