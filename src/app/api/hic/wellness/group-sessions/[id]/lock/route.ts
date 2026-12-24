import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { lockGroupSessionRoster } from "@/services/hic-clinical-service";

export const dynamic = "force-dynamic";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("hic:group_manage");
    const { id } = await context.params;
    const session = await lockGroupSessionRoster(id, actor);
    return ok({ session });
  } catch (error) {
    return handleApiError(error);
  }
}
