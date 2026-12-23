import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { KIOSK_TOKEN_HEADER, requireKioskDevice } from "@/lib/kiosk-auth";
import {
  DEFAULT_MAX_JSON_BYTES,
  handleApiError,
  ok,
  readJsonBody,
} from "@/lib/api-response";
import { issueTokenForSlot } from "@/services/queue-service";
import { issueTokenSchema } from "@/validators/queue";

export async function POST(request: NextRequest) {
  try {
    const hasKioskHeader = request.headers.has(KIOSK_TOKEN_HEADER);
    const principal = hasKioskHeader
      ? { kind: "KIOSK" as const, device: await requireKioskDevice(request) }
      : { kind: "STAFF" as const, actor: await requirePermission("appointments:write") };

    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = issueTokenSchema.parse(body);
    const result = await issueTokenForSlot(input, principal);
    return ok(result, result.replayed ? 200 : 201);
  } catch (error) {
    return handleApiError(error);
  }
}
