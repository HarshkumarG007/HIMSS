import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { getBillById, updateBillAdjustments } from "@/services/billing-service";
import { updateBillAdjustmentsSchema } from "@/validators/billing";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("billing:read");
    const { id } = await params;
    const bill = await getBillById(id, actor);
    return ok({ bill });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("billing:write");
    const { id } = await params;
    const body = await readJsonBody(request);
    const parsed = updateBillAdjustmentsSchema.parse(body);
    const bill = await updateBillAdjustments(id, parsed, actor);
    return ok({ bill });
  } catch (error) {
    return handleApiError(error);
  }
}
