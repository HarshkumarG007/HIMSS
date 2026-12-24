import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { listCareConsents, recordCareConsent } from "@/services/hic-service";
import { createCareConsentSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:read");
    const patientId = request.nextUrl.searchParams.get("patientId") ?? undefined;
    const consents = await listCareConsents(actor, patientId);
    return ok({ consents });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:consent_write");
    const body = await readJsonBody(request);
    const parsed = createCareConsentSchema.parse(body);
    const consent = await recordCareConsent(parsed, actor);
    return created({ consent });
  } catch (error) {
    return handleApiError(error);
  }
}
