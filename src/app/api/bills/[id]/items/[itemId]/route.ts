import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { deleteBillItem, updateBillItem } from "@/services/billing-service";
import { updateBillItemSchema } from "@/validators/billing";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  try {
    const actor = await requirePermission("billing:write");
    const { id, itemId } = await params;
    const body = await readJsonBody(request);
    const parsed = updateBillItemSchema.parse(body);
    const bill = await updateBillItem(id, itemId, parsed, actor);
    return ok({ bill });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  try {
    const actor = await requirePermission("billing:write");
    const { id, itemId } = await params;
    const bill = await deleteBillItem(id, itemId, actor);
    return ok({ bill });
  } catch (error) {
    return handleApiError(error);
  }
}
