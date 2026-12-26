import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createTeleconsultSchema } from "@/validators/telemedicine";
import { createTeleconsultSession, listTeleconsultSessions } from "@/services/telemedicine-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requirePermission("consultations:read");
    await assertHospitalFeatureEnabled("telemedicine_rpm", { organizationId: user.organizationId, actorRole: user.role });
    return ok(await listTeleconsultSessions(user));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("appointments:write");
    await assertHospitalFeatureEnabled("telemedicine_rpm", { organizationId: user.organizationId, actorRole: user.role });
    const input = createTeleconsultSchema.parse(await readJsonBody(request));
    return created(await createTeleconsultSession(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
