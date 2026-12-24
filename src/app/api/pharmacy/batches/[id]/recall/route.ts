import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { recallBatchSchema } from "@/validators/pharmacy";
import { recallPharmacyBatch } from "@/services/pharmacy-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("pharmacy:manage");
    const { id } = await context.params;
    const input = recallBatchSchema.parse(await readJsonBody(request));
    return ok(await recallPharmacyBatch(id, input.recallReason, user));
  } catch (err) {
    return handleApiError(err);
  }
}
