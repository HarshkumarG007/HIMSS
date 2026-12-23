import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { checkInToken } from "@/services/queue-service";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("queue:operate");
    const { id } = await context.params;
    const token = await checkInToken(id, actor);
    return ok({ token });
  } catch (error) {
    return handleApiError(error);
  }
}
