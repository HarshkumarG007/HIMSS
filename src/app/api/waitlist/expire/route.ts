import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { expireStaleWaitlistOffers } from "@/services/waitlist-service";

export async function POST() {
  try {
    const actor = await requirePermission("waitlist:manage");
    const result = await expireStaleWaitlistOffers(actor);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
