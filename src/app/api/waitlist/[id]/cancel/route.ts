import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { cancelWaitlistEntry } from "@/services/waitlist-service";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("waitlist:manage");
    const { id } = await context.params;
    const entry = await cancelWaitlistEntry(id, actor);
    return ok({ entry });
  } catch (error) {
    return handleApiError(error);
  }
}
