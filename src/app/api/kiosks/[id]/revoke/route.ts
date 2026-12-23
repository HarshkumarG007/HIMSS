import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { revokeKioskDevice } from "@/services/queue-service";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("kiosks:manage");
    const { id } = await context.params;
    const device = await revokeKioskDevice(id, actor);
    return ok({ device });
  } catch (error) {
    return handleApiError(error);
  }
}
