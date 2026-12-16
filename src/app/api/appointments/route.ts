import type { NextRequest } from "next/server";
import type { AppointmentStatus } from "@prisma/client";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok } from "@/lib/api-response";
import { createAppointment, listAppointments } from "@/services/appointment-service";
import { appointmentStatuses, createAppointmentSchema } from "@/validators/appointment";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("appointments:read");
    const sp = request.nextUrl.searchParams;
    const rawStatus = sp.get("status");
    const status =
      rawStatus && (appointmentStatuses as readonly string[]).includes(rawStatus)
        ? (rawStatus as AppointmentStatus)
        : undefined;

    const appointments = await listAppointments(
      {
        status,
        doctorId: sp.get("doctorId") ?? undefined,
        patientId: sp.get("patientId") ?? undefined,
        date: sp.get("date") ?? undefined,
      },
      actor
    );

    return ok({ appointments });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("appointments:write");
    const body = await request.json();
    const parsed = createAppointmentSchema.parse(body);
    const appointment = await createAppointment(parsed, actor.id);
    return created({ appointment });
  } catch (error) {
    return handleApiError(error);
  }
}
