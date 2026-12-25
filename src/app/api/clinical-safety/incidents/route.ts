import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createClinicalIncidentSchema } from "@/validators/slice17-ecosystem";
import { createClinicalIncident, listClinicalIncidents } from "@/services/slice17-ecosystem-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("incidents:read");
    return ok(await listClinicalIncidents(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("incidents:report");
    const parsed = createClinicalIncidentSchema.parse(await readJsonBody(request));
    return created(await createClinicalIncident(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
