import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createPatientCondition, listPatientConditions } from "@/services/ehr-document-service";
import { createConditionSchema } from "@/validators/ehr-documents";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("consultations:read");
    const { id } = await context.params;
    const conditions = await listPatientConditions(id, actor);
    return ok({ conditions });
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
    const parsed = createConditionSchema.parse(body);
    const condition = await createPatientCondition(id, parsed, actor);
    return created({ condition });
  } catch (error) {
    return handleApiError(error);
  }
}
