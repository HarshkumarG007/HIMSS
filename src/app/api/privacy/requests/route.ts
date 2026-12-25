import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createDpdpRequestSchema } from "@/validators/complete-prototype";
import { createDpdpRequest, listDpdpRequests } from "@/services/governance-sync-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("dpdp:requests_manage");
    return ok(await listDpdpRequests(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("dpdp:requests_manage");
    const parsed = createDpdpRequestSchema.parse(await readJsonBody(request));
    return created(await createDpdpRequest(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
