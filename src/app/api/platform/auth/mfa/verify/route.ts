import type { NextRequest } from "next/server";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { setPlatformSessionCookie } from "@/lib/platform-security/auth";
import { enforceClientIpRateLimit, extractClientIp } from "@/lib/rate-limit";
import { completePlatformMfaLogin } from "@/services/platform-governance-service";
import { platformMfaVerifySchema } from "@/validators/platform-governance";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const ip = extractClientIp(request);
    await enforceClientIpRateLimit(ip, "platform_mfa", 10, 60_000);
    const parsed = platformMfaVerifySchema.parse(
      await readJsonBody(request, AUTH_MAX_JSON_BYTES)
    );
    const result = await completePlatformMfaLogin({
      challengeToken: parsed.challengeToken,
      totpCode: parsed.totpCode,
      recoveryCode: parsed.recoveryCode,
      deviceLabel: parsed.deviceLabel,
      userAgent: request.headers.get("user-agent"),
      ip,
    });
    await setPlatformSessionCookie(result.jwt, request);
    return ok({
      principal: result.principal,
      usedRecoveryCode: result.usedRecoveryCode,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
