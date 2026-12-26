import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createClinicalAlertSchema } from "@/validators/slice16a-safety-continuity";
import { createClinicalAlert, listClinicalAlerts } from "@/services/continuity-safety-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("clinical:alerts_manage");
    await assertHospitalFeatureEnabled("clinical_safety_engine", { organizationId: actor.organizationId, actorRole: actor.role });
    return ok(await listClinicalAlerts(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("clinical:alerts_manage");
    await assertHospitalFeatureEnabled("clinical_safety_engine", { organizationId: actor.organizationId, actorRole: actor.role });
    const parsed = createClinicalAlertSchema.parse(await readJsonBody(request));
    const res = await createClinicalAlert(parsed, actor);
    return res.idempotentReplay ? ok(res) : created(res);
  } catch (error) {
    return handleApiError(error);
  }
}
