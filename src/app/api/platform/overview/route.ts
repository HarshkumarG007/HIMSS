import { handleApiError, ok } from "@/lib/api-response";
import {
  listPlatformGovernanceOverview,
  requirePlatformPrincipal,
} from "@/services/platform-governance-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const principal = await requirePlatformPrincipal();
    const overview = await listPlatformGovernanceOverview(principal);
    return ok(overview);
  } catch (error) {
    return handleApiError(error);
  }
}
