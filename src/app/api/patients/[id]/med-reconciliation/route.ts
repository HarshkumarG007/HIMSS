import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { createMedRecSchema } from "@/validators/slice16a-safety-continuity";
import {
  createPatientMedReconciliation,
  listPatientMedReconciliations,
} from "@/services/continuity-safety-service";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("clinical:alerts_manage");
    await assertHospitalFeatureEnabled("clinical_safety_engine", { organizationId: actor.organizationId, actorRole: actor.role });
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid patient ID");
    return ok(await listPatientMedReconciliations(id, actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("clinical:alerts_manage");
    await assertHospitalFeatureEnabled("clinical_safety_engine", { organizationId: actor.organizationId, actorRole: actor.role });
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid patient ID");
    const parsed = createMedRecSchema.parse(await readJsonBody(request));
    return created(await createPatientMedReconciliation(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
