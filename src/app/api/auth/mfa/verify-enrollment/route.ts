import type { NextRequest } from "next/server";
import { requireAuth, setSessionCookie, signSessionToken } from "@/lib/auth";
import { extractClientIp } from "@/lib/rate-limit";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { confirmMfaEnrollment } from "@/services/mfa-service";
import { mfaEnrollVerifySchema } from "@/validators/mfa";

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request, AUTH_MAX_JSON_BYTES);
    const parsed = mfaEnrollVerifySchema.parse(body);
    const actor = parsed.challengeToken ? null : await requireAuth();
    const clientIp = extractClientIp(request);

    const result = await confirmMfaEnrollment({
      actor,
      challengeToken: parsed.challengeToken,
      code: parsed.code,
      clientIp,
    });

    if (result.sessionUser) {
      const token = await signSessionToken({
        sub: result.sessionUser.id,
        role: result.sessionUser.role,
        name: result.sessionUser.name,
        ver: result.sessionUser.sessionVersion,
        orgId: result.sessionUser.organizationId,
        facId: result.sessionUser.facilityId,
        mfa: true,
      });
      await setSessionCookie(token, request);
    }

    return ok({
      mfaEnabled: true,
      recoveryCodes: result.recoveryCodes,
      sessionIssued: Boolean(result.sessionUser),
      ...(result.sessionUser
        ? {
            user: {
              id: result.sessionUser.id,
              name: result.sessionUser.name,
              email: result.sessionUser.email,
              role: result.sessionUser.role,
              organizationId: result.sessionUser.organizationId,
              facilityId: result.sessionUser.facilityId,
            },
          }
        : {}),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
