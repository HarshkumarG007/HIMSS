import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { updateAppointmentStatus } from "@/services/appointment-service";
import { updateAppointmentStatusSchema } from "@/validators/appointment";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("appointments:status_own");
    const { id } = await params;
    const body = await readJsonBody(request);
    const { status } = updateAppointmentStatusSchema.parse(body);
    const appointment = await updateAppointmentStatus(id, status, actor);
    return ok({ appointment });
  } catch (error) {
    return handleApiError(error);
  }
}
