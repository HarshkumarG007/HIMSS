import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getPatient360View } from "@/services/clinical-safety-service";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("patients:read");
    const { id } = await context.params;
    const view = await getPatient360View(id, actor);
    return ok(view);
  } catch (error) {
    return handleApiError(error);
  }
}
