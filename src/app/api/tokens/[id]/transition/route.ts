import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import {
  DEFAULT_MAX_JSON_BYTES,
  handleApiError,
  ok,
  readJsonBody,
} from "@/lib/api-response";
import { transitionQueueToken } from "@/services/queue-service";
import { queueTokenActionSchema } from "@/validators/queue";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("queue:operate");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = queueTokenActionSchema.parse(body);
    if (input.action === "ESCALATE") {
      await requirePermission("queue:escalate");
    }
    const { id } = await context.params;
    const result = await transitionQueueToken(id, input.action, input.reason, actor);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
