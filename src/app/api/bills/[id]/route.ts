import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getBillById, updateBillAdjustments } from "@/services/billing-service";
import { updateBillAdjustmentsSchema } from "@/validators/billing";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireRole(["ADMIN", "RECEPTION"]);
    const { id } = await params;
    const bill = await getBillById(id);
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
    const actor = await requireRole(["ADMIN", "RECEPTION"]);
    const { id } = await params;
    const body = await request.json();
    const parsed = updateBillAdjustmentsSchema.parse(body);
    const bill = await updateBillAdjustments(id, parsed, actor.id);
    return ok({ bill });
  } catch (error) {
    return handleApiError(error);
  }
}
