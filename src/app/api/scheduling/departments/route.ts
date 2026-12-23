import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { listDepartments } from "@/services/scheduling-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("schedules:read");
    const departments = await listDepartments(actor);
    return ok({ departments });
  } catch (error) {
    return handleApiError(error);
  }
}
