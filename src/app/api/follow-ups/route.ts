import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createFollowUpSchema } from "@/validators/slice15-ai-progression";
import { createFollowUp, listFollowUps } from "@/services/progression-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("followups:manage");
    return ok(await listFollowUps(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("followups:manage");
    const parsed = createFollowUpSchema.parse(await readJsonBody(request));
    return created(await createFollowUp(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
