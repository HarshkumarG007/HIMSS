import type { NextRequest } from "next/server";
import { clearSessionCookie, requireAuth } from "@/lib/auth";
import { extractClientIp } from "@/lib/rate-limit";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { disableMfaForUser } from "@/services/mfa-service";
import { mfaDisableSchema } from "@/validators/mfa";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireAuth();
    const body = await readJsonBody(request, AUTH_MAX_JSON_BYTES);
    const parsed = mfaDisableSchema.parse(body);
    const clientIp = extractClientIp(request);

    await disableMfaForUser(actor, {
      password: parsed.password,
      code: parsed.code,
      recoveryCode: parsed.recoveryCode,
      clientIp,
    });

    // Clear cookie immediately since disable_user_mfa increments sessionVersion.
    await clearSessionCookie();
    return ok({ mfaEnabled: false, reauthRequired: true });
  } catch (error) {
    return handleApiError(error);
  }
}
