import type { NextRequest } from "next/server";
import { setSessionCookie, signSessionToken } from "@/lib/auth";
import { extractClientIp } from "@/lib/rate-limit";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { verifyMfaLoginChallenge } from "@/services/mfa-service";
import { mfaChallengeVerifySchema } from "@/validators/mfa";

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request, AUTH_MAX_JSON_BYTES);
    const parsed = mfaChallengeVerifySchema.parse(body);
    const clientIp = extractClientIp(request);

    const verified = await verifyMfaLoginChallenge({
      challengeToken: parsed.challengeToken,
      code: parsed.code,
      recoveryCode: parsed.recoveryCode,
      clientIp,
    });

    const token = await signSessionToken({
      sub: verified.id,
      role: verified.role,
      name: verified.name,
      ver: verified.sessionVersion,
      orgId: verified.organizationId,
      facId: verified.facilityId,
      mfa: true,
    });
    await setSessionCookie(token, request);

    return ok({
      usedRecoveryCode: verified.usedRecoveryCode,
      user: {
        id: verified.id,
        name: verified.name,
        email: verified.email,
        role: verified.role,
        organizationId: verified.organizationId,
        facilityId: verified.facilityId,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
