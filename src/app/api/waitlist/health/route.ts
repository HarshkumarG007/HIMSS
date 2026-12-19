import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getWaitlistAutomationHealth } from "@/services/waitlist-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("waitlist:manage");
    const health = await getWaitlistAutomationHealth(actor);
    return ok(health);
  } catch (error) {
    return handleApiError(error);
  }
}
