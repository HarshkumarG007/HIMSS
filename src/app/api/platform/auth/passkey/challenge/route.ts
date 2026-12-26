import type { NextRequest } from "next/server";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { enforceClientIpRateLimit, extractClientIp } from "@/lib/rate-limit";
import { beginPlatformPasskeyLogin } from "@/services/platform-governance-service";
import { platformPasskeyChallengeSchema } from "@/validators/platform-governance";

export const dynamic = "force-dynamic";

function resolveExpectedRpId(request: NextRequest): string {
  const configured = process.env.APP_ORIGIN?.split(",")[0]?.trim();
  if (configured) {
    try {
      return new URL(configured).hostname;
    } catch {
      // Fallback below
    }
  }
  return request.nextUrl.hostname;
}

export async function POST(request: NextRequest) {
  try {
    const ip = extractClientIp(request);
    await enforceClientIpRateLimit(ip, "platform_passkey_challenge", 10, 60_000);
    const parsed = platformPasskeyChallengeSchema.parse(
      await readJsonBody(request, AUTH_MAX_JSON_BYTES)
    );
    const options = await beginPlatformPasskeyLogin(parsed.email, resolveExpectedRpId(request));
    return ok({ options });
  } catch (error) {
    return handleApiError(error);
  }
}
