import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { updateFacilityAnnouncement } from "@/services/patient-access-service";
import { facilityAnnouncementSchema } from "@/validators/patient-access";

export async function PATCH(request: NextRequest) {
  try {
    const actor = await requirePermission("schedules:manage");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = facilityAnnouncementSchema.parse(body);
    const facility = await updateFacilityAnnouncement(input.announcement, actor);
    return ok({ facility });
  } catch (error) {
    return handleApiError(error);
  }
}
