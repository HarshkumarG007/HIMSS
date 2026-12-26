import type { NextRequest } from "next/server";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import {
  requirePlatformPrincipal,
  stepUpPlatformSession,
} from "@/services/platform-governance-service";
import { platformStepUpSchema } from "@/validators/platform-governance";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const principal = await requirePlatformPrincipal();
    const parsed = platformStepUpSchema.parse(
      await readJsonBody(request, AUTH_MAX_JSON_BYTES)
    );
    const result = await stepUpPlatformSession(principal, parsed);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
