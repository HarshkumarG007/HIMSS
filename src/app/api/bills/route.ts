import type { NextRequest } from "next/server";
import type { PaymentStatus } from "@/generated/prisma/client";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createBill, listBills } from "@/services/billing-service";
import { createBillSchema } from "@/validators/billing";
import { parseListPagination } from "@/validators/common";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("billing:read");
    const sp = request.nextUrl.searchParams;
    const rawStatus = sp.get("paymentStatus");
    const paymentStatus =
      rawStatus === "NO_CHARGE" ||
      rawStatus === "UNPAID" ||
      rawStatus === "PARTIALLY_PAID" ||
      rawStatus === "PAID"
        ? (rawStatus as PaymentStatus)
        : undefined;
    const { page, limit } = parseListPagination(sp, 100);

    const bills = await listBills(
      {
        paymentStatus,
        q: sp.get("q") ?? undefined,
        page,
        limit,
      },
      actor
    );
    return ok({ bills });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("billing:write");
    const body = await readJsonBody(request);
    const parsed = createBillSchema.parse(body);
    const bill = await createBill(parsed, actor);
    return created({ bill });
  } catch (error) {
    return handleApiError(error);
  }
}
