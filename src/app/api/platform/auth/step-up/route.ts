import type { NextRequest } from "next/server";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { enforceActorRateLimit, enforceClientIpRateLimit, extractClientIp } from "@/lib/rate-limit";
import {
  requirePlatformPrincipal,
  stepUpPlatformSession,
} from "@/services/platform-governance-service";
import { platformStepUpSchema } from "@/validators/platform-governance";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const ip = extractClientIp(request);
    await enforceClientIpRateLimit(ip, "platform_step_up_ip", 5, 10 * 60_000);
    const principal = await requirePlatformPrincipal();
    await enforceActorRateLimit(principal.id, "platform_step_up_actor", 5, 10 * 60_000);
    const parsed = platformStepUpSchema.parse(
      await readJsonBody(request, AUTH_MAX_JSON_BYTES)
    );
    const result = await stepUpPlatformSession(principal, parsed);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
