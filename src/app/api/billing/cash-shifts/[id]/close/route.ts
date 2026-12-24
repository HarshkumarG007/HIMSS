import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { closeCashShiftSchema } from "@/validators/revenue-masters";
import { closeCashShift } from "@/services/revenue-masters-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("payments:record");
    const { id } = await context.params;
    const input = closeCashShiftSchema.parse(await readJsonBody(request));
    return ok(await closeCashShift(id, input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
