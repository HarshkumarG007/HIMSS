import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getContinuityScorecard } from "@/services/continuity-safety-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("continuity:manage");
    return ok(await getContinuityScorecard(actor));
  } catch (error) {
    return handleApiError(error);
  }
}
