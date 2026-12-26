import { handleApiError, ok } from "@/lib/api-response";
import { getShowcaseCatalogPayload } from "@/lib/platform-showcase";
import { requirePlatformOwner } from "@/services/platform-governance-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const principal = await requirePlatformOwner();
    return ok({
      principal: { id: principal.id, displayName: principal.displayName, role: principal.role },
      ...getShowcaseCatalogPayload(),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
