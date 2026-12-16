import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getAdmissionById } from "@/services/ward-admission-service";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(["ADMIN", "RECEPTION", "DOCTOR"]);
    const { id } = await params;
    const admission = await getAdmissionById(id, actor);
    return ok({ admission });
  } catch (error) {
    return handleApiError(error);
  }
}
