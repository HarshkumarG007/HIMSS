import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createGroupSession, listGroupSessions } from "@/services/hic-clinical-service";
import { createGroupSessionSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("hic:read");
    const sessions = await listGroupSessions(actor);
    return ok({ sessions });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:group_manage");
    const body = await readJsonBody(request);
    const parsed = createGroupSessionSchema.parse(body);
    const result = await createGroupSession(parsed, actor);
    return created(result);
  } catch (error) {
    return handleApiError(error);
  }
}
