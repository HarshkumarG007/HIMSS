import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createPatient, listPatients } from "@/services/patient-service";
import { paginationQuerySchema } from "@/validators/common";
import { createPatientSchema } from "@/validators/patient";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("patients:read");
    const sp = request.nextUrl.searchParams;
    const query = paginationQuerySchema.parse({
      q: sp.get("q") ?? undefined,
      page: sp.get("page") ?? undefined,
      limit: sp.get("limit") ?? undefined,
    });

    const result = await listPatients(query, actor);
    return ok(
      { patients: result.patients },
      200,
      { total: result.total, page: result.page, limit: result.limit }
    );
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("patients:write");
    const body = await readJsonBody(request);
    const parsed = createPatientSchema.parse(body);
    const patient = await createPatient(parsed, actor);
    return created({ patient });
  } catch (error) {
    return handleApiError(error);
  }
}
