import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getProactiveActionBoard } from "@/services/emergency-ops-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("reports:read");
    return ok(await getProactiveActionBoard(actor));
  } catch (error) {
    return handleApiError(error);
  }
}
