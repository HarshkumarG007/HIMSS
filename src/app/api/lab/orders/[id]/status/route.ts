import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { updateLabOrderStatusSchema } from "@/validators/lab";
import { updateLabOrderStatus } from "@/services/lab-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("lab:manage");
    const { id } = await context.params;
    const input = updateLabOrderStatusSchema.parse(await readJsonBody(request));
    return ok(await updateLabOrderStatus(id, input.status, user));
  } catch (err) {
    return handleApiError(err);
  }
}
