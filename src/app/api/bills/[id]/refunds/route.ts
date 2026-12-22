import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { recordPaymentWithStatus } from "@/services/billing-service";
import { idempotencyKeySchema, recordRefundSchema } from "@/validators/billing";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("payments:refund");
    const { id } = await params;
    const rawHeaderKey = request.headers.get("idempotency-key");
    const headerKey =
      rawHeaderKey !== null ? idempotencyKeySchema.parse(rawHeaderKey) : undefined;
    const body = await readJsonBody(request);
    const parsed = recordRefundSchema.parse(body);

    if (headerKey && parsed.idempotencyKey && headerKey !== parsed.idempotencyKey) {
      throw badRequest("Conflicting Idempotency-Key header and request body values", {
        idempotencyKey: ["Header and body idempotency keys must match"],
      });
    }

    const resolvedKey = headerKey ?? parsed.idempotencyKey ?? undefined;
    const result = await recordPaymentWithStatus(
      id,
      { ...parsed, kind: "REFUND", idempotencyKey: resolvedKey },
      actor
    );

    if (result.replayed) {
      return ok(
        {
          bill: result.bill,
          payment: result.payment,
          replaySemantics: result.replaySemantics,
          idempotentReplay: true,
        },
        200,
        undefined,
        { "Idempotency-Replayed": "true" }
      );
    }

    return created({
      bill: result.bill,
      payment: result.payment,
      replaySemantics: result.replaySemantics,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
