import type { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth";
import { extractClientIp } from "@/lib/rate-limit";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { beginMfaEnrollment } from "@/services/mfa-service";
import { mfaEnrollStartSchema } from "@/validators/mfa";

export async function POST(request: NextRequest) {
  try {
    const rawBody = await readJsonBody(request, AUTH_MAX_JSON_BYTES, true);
    const parsed = mfaEnrollStartSchema.parse(rawBody ?? {});
    const actor = parsed.challengeToken ? null : await requireAuth();
    const clientIp = extractClientIp(request);
    const result = await beginMfaEnrollment({
      actor,
      challengeToken: parsed.challengeToken,
      clientIp,
    });
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
