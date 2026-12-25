import { requireAuth } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { listAiDraftReviews } from "@/services/ai-assist-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireAuth();
    return ok(await listAiDraftReviews(actor));
  } catch (error) {
    return handleApiError(error);
  }
}
