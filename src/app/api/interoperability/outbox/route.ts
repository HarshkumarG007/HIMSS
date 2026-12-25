import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createOutboxEventSchema } from "@/validators/complete-prototype";
import { enqueueOutboxEvent, listOutboxEvents } from "@/services/governance-sync-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("outbox:manage");
    return ok(await listOutboxEvents(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("outbox:manage");
    const parsed = createOutboxEventSchema.parse(await readJsonBody(request));
    return created(await enqueueOutboxEvent(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
