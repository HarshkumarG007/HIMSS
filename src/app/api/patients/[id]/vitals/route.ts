import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { listPatientVitals, recordPatientVitals } from "@/services/clinical-safety-service";
import { createVitalsSchema } from "@/validators/clinical-safety";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("patients:read");
    const { id } = await context.params;
    const vitals = await listPatientVitals(id, actor);
    return ok({ vitals });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("vitals:write");
    const { id } = await context.params;
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = createVitalsSchema.parse(body);
    const vital = await recordPatientVitals(id, input, actor);
    return created({ vital });
  } catch (error) {
    return handleApiError(error);
  }
}
