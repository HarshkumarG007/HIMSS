import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { listPractitioners } from "@/services/hic-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("doctors:read");
    const practitioners = await listPractitioners(actor);
    return ok({ practitioners });
  } catch (error) {
    return handleApiError(error);
  }
}
