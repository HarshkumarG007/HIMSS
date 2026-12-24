import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { ackCriticalLabSchema } from "@/validators/lab";
import { acknowledgeCriticalLabResult } from "@/services/lab-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("lab:critical_ack");
    const { id } = await context.params;
    const input = ackCriticalLabSchema.parse(await readJsonBody(request));
    return ok(await acknowledgeCriticalLabResult(id, input.criticalAckNote, user));
  } catch (err) {
    return handleApiError(err);
  }
}
