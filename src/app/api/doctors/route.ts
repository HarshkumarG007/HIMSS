import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { created, handleApiError, ok } from "@/lib/api-response";
import { createDoctor, listDoctors } from "@/services/doctor-service";
import { createDoctorSchema } from "@/validators/doctor";

export async function GET(request: NextRequest) {
  try {
    await requireRole(["ADMIN", "RECEPTION", "DOCTOR"]);
    const sp = request.nextUrl.searchParams;
    const department = sp.get("department") ?? undefined;
    const activeParam = sp.get("active");
    const active =
      activeParam === "true"
        ? true
        : activeParam === "false"
          ? false
          : undefined;

    const doctors = await listDoctors({ department, active });
    return ok({ doctors });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = createDoctorSchema.parse(body);
    const doctor = await createDoctor(parsed);
    return created({ doctor });
  } catch (error) {
    return handleApiError(error);
  }
}
