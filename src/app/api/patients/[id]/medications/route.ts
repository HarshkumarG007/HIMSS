import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createActiveMedication, listActiveMedications } from "@/services/ehr-document-service";
import { createActiveMedicationSchema } from "@/validators/ehr-documents";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("consultations:read");
    const { id } = await context.params;
    const medications = await listActiveMedications(id, actor);
    return ok({ medications });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("ehr:conditions_write");
    const { id } = await context.params;
    const body = await readJsonBody(request);
    const parsed = createActiveMedicationSchema.parse(body);
    const medication = await createActiveMedication(id, parsed, actor);
    return created({ medication });
  } catch (error) {
    return handleApiError(error);
  }
}
