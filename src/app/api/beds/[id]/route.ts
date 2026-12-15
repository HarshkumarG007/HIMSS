import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { updateBedStatus } from "@/services/ward-admission-service";
import { updateBedStatusSchema } from "@/validators/ward-bed";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const { id } = await params;
    const body = await request.json();
    const { status } = updateBedStatusSchema.parse(body);
    const bed = await updateBedStatus(id, status, actor.id);
    return ok({ bed });
  } catch (error) {
    return handleApiError(error);
  }
}
