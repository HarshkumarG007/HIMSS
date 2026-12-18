import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { listSlotInstances } from "@/services/scheduling-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("schedules:read");
    const date = request.nextUrl.searchParams.get("date") ?? undefined;
    const doctorId = request.nextUrl.searchParams.get("doctorId") ?? undefined;
    const departmentId = request.nextUrl.searchParams.get("departmentId") ?? undefined;
    const data = await listSlotInstances({ date, doctorId, departmentId }, actor);
    return ok(data);
  } catch (error) {
    return handleApiError(error);
  }
}
