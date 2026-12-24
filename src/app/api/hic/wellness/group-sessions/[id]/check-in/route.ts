import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { checkInGroupAttendee } from "@/services/hic-clinical-service";
import { groupCheckInSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("hic:group_manage");
    const { id } = await context.params;
    const body = await readJsonBody(request);
    const parsed = groupCheckInSchema.parse(body);
    const result = await checkInGroupAttendee(id, parsed.accessCode, actor);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
