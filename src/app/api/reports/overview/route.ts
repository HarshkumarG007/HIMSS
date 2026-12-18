import type { NextRequest } from "next/server";
import type { AdmissionStatus, PaymentStatus } from "@/generated/prisma/client";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { enforceActorRateLimit } from "@/lib/rate-limit";
import { getOperationsReport } from "@/services/dashboard-service";
import { parseListPagination } from "@/validators/common";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("reports:read");
    await enforceActorRateLimit(actor.id, "reports_overview", 30, 60_000);
    const sp = request.nextUrl.searchParams;
    const rawAdm = sp.get("admissionStatus");
    const rawPay = sp.get("paymentStatus");

    const admissionStatus =
      rawAdm === "ADMITTED" || rawAdm === "DISCHARGED"
        ? (rawAdm as AdmissionStatus)
        : undefined;

    const paymentStatus =
      rawPay === "NO_CHARGE" ||
      rawPay === "UNPAID" ||
      rawPay === "PARTIALLY_PAID" ||
      rawPay === "PAID"
        ? (rawPay as PaymentStatus)
        : undefined;
    const { page, limit } = parseListPagination(sp, 100);

    const rows = await getOperationsReport(
      {
        q: sp.get("q") ?? undefined,
        admissionStatus,
        paymentStatus,
        page,
        limit,
      },
      actor
    );

    return ok({ rows });
  } catch (error) {
    return handleApiError(error);
  }
}
