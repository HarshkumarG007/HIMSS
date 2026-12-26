import type { NextRequest } from "next/server";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { enforceClientIpRateLimit, extractClientIp } from "@/lib/rate-limit";
import { beginPlatformOwnerLogin } from "@/services/platform-governance-service";
import { platformLoginSchema } from "@/validators/platform-governance";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const ip = extractClientIp(request);
    await enforceClientIpRateLimit(ip, "platform_login", 10, 60_000);
    const parsed = platformLoginSchema.parse(await readJsonBody(request, AUTH_MAX_JSON_BYTES));
    const result = await beginPlatformOwnerLogin(parsed.email, parsed.password);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
