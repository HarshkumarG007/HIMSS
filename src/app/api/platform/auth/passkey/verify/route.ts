import type { NextRequest } from "next/server";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { setPlatformSessionCookie } from "@/lib/platform-security/auth";
import { enforceClientIpRateLimit, extractClientIp } from "@/lib/rate-limit";
import { completePlatformPasskeyLogin } from "@/services/platform-governance-service";
import { platformPasskeyVerifySchema } from "@/validators/platform-governance";

export const dynamic = "force-dynamic";

function resolveExpectedOrigin(request: NextRequest): { origin: string; rpId: string } {
  const configured = process.env.APP_ORIGIN?.split(",")[0]?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      return { origin: parsed.origin, rpId: parsed.hostname };
    } catch {
      // Fallback below
    }
  }
  return { origin: request.nextUrl.origin, rpId: request.nextUrl.hostname };
}

export async function POST(request: NextRequest) {
  try {
    const ip = extractClientIp(request);
    await enforceClientIpRateLimit(ip, "platform_passkey_verify", 10, 60_000);
    const parsed = platformPasskeyVerifySchema.parse(
      await readJsonBody(request, AUTH_MAX_JSON_BYTES)
    );
    const { origin, rpId } = resolveExpectedOrigin(request);
    const result = await completePlatformPasskeyLogin({
      ...parsed,
      expectedOrigin: origin,
      expectedRpId: rpId,
      userAgent: request.headers.get("user-agent"),
      ip,
    });
    await setPlatformSessionCookie(result.jwt, request);
    return ok({ principal: result.principal });
  } catch (error) {
    return handleApiError(error);
  }
}
