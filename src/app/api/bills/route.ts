import type { NextRequest } from "next/server";
import type { PaymentStatus } from "@prisma/client";
import { requireRole } from "@/lib/auth";
import { created, handleApiError, ok } from "@/lib/api-response";
import { createBill, listBills } from "@/services/billing-service";
import { createBillSchema } from "@/validators/billing";

export async function GET(request: NextRequest) {
  try {
    await requireRole(["ADMIN", "RECEPTION"]);
    const sp = request.nextUrl.searchParams;
    const rawStatus = sp.get("paymentStatus");
    const paymentStatus =
      rawStatus === "UNPAID" ||
      rawStatus === "PARTIALLY_PAID" ||
      rawStatus === "PAID"
        ? (rawStatus as PaymentStatus)
        : undefined;

    const bills = await listBills({
      paymentStatus,
      q: sp.get("q") ?? undefined,
    });
    return ok({ bills });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireRole(["ADMIN", "RECEPTION"]);
    const body = await request.json();
    const parsed = createBillSchema.parse(body);
    const bill = await createBill(parsed);
    return created({ bill });
  } catch (error) {
    return handleApiError(error);
  }
}
