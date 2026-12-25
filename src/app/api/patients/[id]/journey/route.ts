import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { getPatientJourneyTimeline } from "@/services/patient-journey-service";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("patients:read");
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid patient ID");
    return ok(await getPatientJourneyTimeline(id, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
