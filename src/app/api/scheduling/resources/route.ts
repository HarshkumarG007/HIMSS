import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createResource, listResources } from "@/services/scheduling-service";
import { createResourceSchema } from "@/validators/scheduling";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("schedules:read");
    const resources = await listResources(actor);
    return ok({ resources });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("schedules:manage");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = createResourceSchema.parse(body);
    const resource = await createResource(input, actor);
    return created({ resource });
  } catch (error) {
    return handleApiError(error);
  }
}
