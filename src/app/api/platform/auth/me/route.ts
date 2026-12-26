import { handleApiError, ok } from "@/lib/api-response";
import { requirePlatformPrincipal } from "@/services/platform-governance-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const principal = await requirePlatformPrincipal();
    return ok({
      principal: {
        ...principal,
        stepUpVerifiedAt: principal.stepUpVerifiedAt?.toISOString() ?? null,
        expiresAt: principal.expiresAt.toISOString(),
        clinicalDataAccess: false,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
