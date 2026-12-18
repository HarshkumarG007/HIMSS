import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { listQueueSessions } from "@/services/queue-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("queue:read");
    const date = request.nextUrl.searchParams.get("date") ?? undefined;
    const result = await listQueueSessions({ date }, actor);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
