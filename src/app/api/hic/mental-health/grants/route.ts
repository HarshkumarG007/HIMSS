import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import {
  createMentalHealthGrant,
  listMentalHealthGrants,
  revokeMentalHealthGrant,
} from "@/services/mental-health-service";
import {
  createMentalHealthGrantSchema,
  revokeMentalHealthGrantSchema,
} from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:mh_grant_manage");
    const patientId = request.nextUrl.searchParams.get("patientId") ?? undefined;
    const grants = await listMentalHealthGrants(actor, patientId);
    return ok({ grants });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:mh_grant_manage");
    const body = await readJsonBody(request);
    const parsed = createMentalHealthGrantSchema.parse(body);
    const grant = await createMentalHealthGrant(parsed, actor);
    return created({ grant });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:mh_grant_manage");
    const body = await readJsonBody(request);
    const parsed = revokeMentalHealthGrantSchema.parse(body);
    const grant = await revokeMentalHealthGrant(parsed.grantId, actor);
    return ok({ grant });
  } catch (error) {
    return handleApiError(error);
  }
}
