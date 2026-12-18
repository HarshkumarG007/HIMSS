import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createDoctor, listDoctors } from "@/services/doctor-service";
import { parseListPagination } from "@/validators/common";
import { createDoctorSchema } from "@/validators/doctor";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("doctors:read");
    const sp = request.nextUrl.searchParams;
    const department = sp.get("department") ?? undefined;
    const activeParam = sp.get("active");
    const active =
      activeParam === "true"
        ? true
        : activeParam === "false"
          ? false
          : undefined;
    const { page, limit } = parseListPagination(sp, 100);

    const doctors = await listDoctors({ department, active, page, limit }, actor);
    return ok({ doctors });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("doctors:manage");
    const body = await readJsonBody(request);
    const parsed = createDoctorSchema.parse(body);
    const doctor = await createDoctor(parsed, actor);
    return created({ doctor });
  } catch (error) {
    return handleApiError(error);
  }
}
