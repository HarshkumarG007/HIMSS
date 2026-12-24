import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { updateActiveMedicationStatus } from "@/services/ehr-document-service";
import { updateActiveMedicationSchema } from "@/validators/ehr-documents";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; medicationId: string }> }
) {
  try {
    const actor = await requirePermission("ehr:conditions_write");
    const { id, medicationId } = await context.params;
    const body = await readJsonBody(request);
    const parsed = updateActiveMedicationSchema.parse(body);
    const medication = await updateActiveMedicationStatus(id, medicationId, parsed, actor);
    return ok({ medication });
  } catch (error) {
    return handleApiError(error);
  }
}
