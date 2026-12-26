import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { transitionTeleconsultSchema } from "@/validators/telemedicine";
import { transitionTeleconsultSession } from "@/services/telemedicine-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("consultations:write");
    await assertHospitalFeatureEnabled("telemedicine_rpm", { organizationId: user.organizationId, actorRole: user.role });
    const { id } = await context.params;
    const input = transitionTeleconsultSchema.parse(await readJsonBody(request));
    return ok(await transitionTeleconsultSession(id, input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
