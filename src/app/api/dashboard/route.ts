import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getDashboardSummary } from "@/services/dashboard-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("dashboard:read");
    const summary = await getDashboardSummary(actor);
    return ok(summary);
  } catch (error) {
    return handleApiError(error);
  }
}
