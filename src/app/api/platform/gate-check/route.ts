import type { NextRequest } from "next/server";
import { handleApiError, ok } from "@/lib/api-response";
import {
  checkServerPlatformFeatureGate,
  requirePlatformPrincipal,
} from "@/services/platform-governance-service";
import type { GovernanceEnvironment } from "@/lib/platform-security/feature-gate";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requirePlatformPrincipal();
    const sp = request.nextUrl.searchParams;
    const featureKey = sp.get("featureKey") ?? "";
    const envParam = sp.get("env")?.trim().toLowerCase();
    const env: GovernanceEnvironment | undefined =
      envParam === "dev" || envParam === "demo" || envParam === "pilot" || envParam === "prod"
        ? envParam
        : undefined;
    const decision = await checkServerPlatformFeatureGate({
      featureKey,
      env,
      organizationId: sp.get("orgId"),
      actorRole: sp.get("role"),
    });
    return ok({ decision });
  } catch (error) {
    return handleApiError(error);
  }
}
