import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { callNextToken } from "@/services/queue-service";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("queue:operate");
    const { id } = await context.params;
    const result = await callNextToken(id, actor);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
