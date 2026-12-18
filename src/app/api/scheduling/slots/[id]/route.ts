import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { updateSlotInstance } from "@/services/scheduling-service";
import { updateSlotInstanceSchema } from "@/validators/scheduling";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("schedules:manage");
    const { id } = await context.params;
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = updateSlotInstanceSchema.parse(body);
    const slot = await updateSlotInstance(id, input, actor);
    return ok({ slot });
  } catch (error) {
    return handleApiError(error);
  }
}
