import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createScheduleException, listScheduleExceptions } from "@/services/scheduling-service";
import { createScheduleExceptionSchema } from "@/validators/scheduling";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("schedules:read");
    const dateFrom = request.nextUrl.searchParams.get("dateFrom") ?? undefined;
    const exceptions = await listScheduleExceptions(actor, dateFrom);
    return ok({ exceptions });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("schedules:manage");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = createScheduleExceptionSchema.parse(body);
    const exception = await createScheduleException(input, actor);
    return created({ exception });
  } catch (error) {
    return handleApiError(error);
  }
}
