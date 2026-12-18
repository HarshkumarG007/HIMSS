import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, readJsonBody } from "@/lib/api-response";
import { addBillItem } from "@/services/billing-service";
import { billItemInputSchema } from "@/validators/billing";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("billing:write");
    const { id } = await params;
    const body = await readJsonBody(request);
    const parsed = billItemInputSchema.parse(body);
    const bill = await addBillItem(id, parsed, actor);
    return created({ bill });
  } catch (error) {
    return handleApiError(error);
  }
}
