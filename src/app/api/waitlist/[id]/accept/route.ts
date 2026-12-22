import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { acceptWaitlistOffer } from "@/services/waitlist-service";
import { acceptWaitlistSchema } from "@/validators/clinical-safety";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("waitlist:manage");
    const { id } = await context.params;
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES).catch(() => ({}));
    const input = acceptWaitlistSchema.parse(body);
    const result = await acceptWaitlistOffer(id, input.idempotencyKey, actor, input.offerCode);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
