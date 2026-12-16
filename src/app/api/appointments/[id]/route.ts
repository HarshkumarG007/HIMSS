import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getAppointmentById } from "@/services/appointment-service";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("appointments:read");
    const { id } = await params;
    const appointment = await getAppointmentById(id, actor);
    return ok({ appointment });
  } catch (error) {
    return handleApiError(error);
  }
}
