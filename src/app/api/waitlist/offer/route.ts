import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { offerWaitlistVacancy } from "@/services/waitlist-service";
import { offerWaitlistSchema } from "@/validators/clinical-safety";

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("waitlist:manage");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = offerWaitlistSchema.parse(body);
    const result = await offerWaitlistVacancy(input.slotId, input.ttlMinutes, actor);
    return ok({ offered: result });
  } catch (error) {
    return handleApiError(error);
  }
}
