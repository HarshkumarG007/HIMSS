import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { updatePatientConditionStatus } from "@/services/ehr-document-service";
import { updateConditionSchema } from "@/validators/ehr-documents";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; conditionId: string }> }
) {
  try {
    const actor = await requirePermission("ehr:conditions_write");
    const { id, conditionId } = await context.params;
    const body = await readJsonBody(request);
    const parsed = updateConditionSchema.parse(body);
    const condition = await updatePatientConditionStatus(id, conditionId, parsed, actor);
    return ok({ condition });
  } catch (error) {
    return handleApiError(error);
  }
}
