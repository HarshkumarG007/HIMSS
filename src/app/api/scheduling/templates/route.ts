import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createScheduleTemplate, listScheduleTemplates } from "@/services/scheduling-service";
import { createScheduleTemplateSchema } from "@/validators/scheduling";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("schedules:read");
    const doctorId = request.nextUrl.searchParams.get("doctorId") ?? undefined;
    const templates = await listScheduleTemplates(actor, doctorId);
    return ok({ templates });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("schedules:manage");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = createScheduleTemplateSchema.parse(body);
    const template = await createScheduleTemplate(input, actor);
    return created({ template });
  } catch (error) {
    return handleApiError(error);
  }
}
