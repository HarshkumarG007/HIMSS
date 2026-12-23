import { listUserFacilities, requireAuth } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireAuth();
    const facilities = await listUserFacilities(user.id);
    return ok({
      activeFacilityId: user.facilityId ?? null,
      activeOrganizationId: user.organizationId ?? null,
      facilities,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
