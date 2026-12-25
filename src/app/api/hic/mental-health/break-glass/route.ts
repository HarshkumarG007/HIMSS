import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createBreakGlassSchema } from "@/validators/complete-prototype";
import { createBreakGlassRequest, listBreakGlassRequests } from "@/services/governance-sync-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("hic:mh_grant_manage");
    return ok(await listBreakGlassRequests(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:mh_grant_manage");
    const parsed = createBreakGlassSchema.parse(await readJsonBody(request));
    return created(await createBreakGlassRequest(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
