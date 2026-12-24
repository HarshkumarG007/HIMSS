import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { openCashShiftSchema } from "@/validators/revenue-masters";
import { listCashShifts, openCashShift } from "@/services/revenue-masters-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requirePermission("billing:read");
    return ok(await listCashShifts(user));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("payments:record");
    const input = openCashShiftSchema.parse(await readJsonBody(request));
    return created(await openCashShift(input.openingFloatPaise, user));
  } catch (err) {
    return handleApiError(err);
  }
}
