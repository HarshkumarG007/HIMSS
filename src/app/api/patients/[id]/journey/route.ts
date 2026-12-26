import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { handleApiError, ok } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import {
  JOURNEY_STAGES,
  getPatientJourneyTimeline,
  type JourneyStage,
} from "@/services/patient-journey-service";

export const dynamic = "force-dynamic";

const STAGE_SET: ReadonlySet<string> = new Set(JOURNEY_STAGES);

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("patients:read");
    await assertHospitalFeatureEnabled("universal_health_timeline", { organizationId: actor.organizationId, actorRole: actor.role });
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid patient ID");

    const sp = request.nextUrl.searchParams;
    const rawStages = sp
      .getAll("stage")
      .flatMap((s) => s.split(","))
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const stages = rawStages.filter((s): s is JourneyStage => STAGE_SET.has(s));
    if (rawStages.length > 0 && stages.length !== rawStages.length) {
      throw badRequest("Unsupported timeline stage filter");
    }

    const fromRaw = sp.get("from")?.trim();
    const toRaw = sp.get("to")?.trim();
    const from = fromRaw ? new Date(fromRaw) : undefined;
    const to = toRaw ? new Date(toRaw) : undefined;
    if (from && Number.isNaN(from.getTime())) throw badRequest("Invalid 'from' date parameter");
    if (to && Number.isNaN(to.getTime())) throw badRequest("Invalid 'to' date parameter");

    const limitRaw = sp.get("limit");
    const offsetRaw = sp.get("offset");
    const limit = limitRaw ? Number(limitRaw) : undefined;
    const offset = offsetRaw ? Number(offsetRaw) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
      throw badRequest("'limit' must be an integer between 1 and 100");
    }
    if (offset !== undefined && (!Number.isInteger(offset) || offset < 0 || offset > 5000)) {
      throw badRequest("'offset' must be a non-negative integer <= 5000");
    }

    const q = sp.get("q")?.trim().slice(0, 80) || undefined;

    return ok(
      await getPatientJourneyTimeline(id, actor, {
        stages: stages.length > 0 ? stages : undefined,
        from,
        to,
        q,
        limit,
        offset,
      })
    );
  } catch (error) {
    return handleApiError(error);
  }
}
