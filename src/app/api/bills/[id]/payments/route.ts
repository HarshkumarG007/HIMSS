import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { created, handleApiError } from "@/lib/api-response";
import { recordPayment } from "@/services/billing-service";
import { recordPaymentSchema } from "@/validators/billing";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(["ADMIN", "RECEPTION"]);
    const { id } = await params;
    const body = await request.json();
    const parsed = recordPaymentSchema.parse(body);
    const bill = await recordPayment(id, parsed, actor.id);
    return created({ bill });
  } catch (error) {
    return handleApiError(error);
  }
}
