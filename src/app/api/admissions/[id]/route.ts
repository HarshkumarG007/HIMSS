import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getAdmissionById } from "@/services/ward-admission-service";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("admissions:read");
    const { id } = await params;
    const admission = await getAdmissionById(id, actor);
    return ok({ admission });
  } catch (error) {
    return handleApiError(error);
  }
}
