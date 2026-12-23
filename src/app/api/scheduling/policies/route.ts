import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { listPriorityPolicies, upsertPriorityPolicy } from "@/services/scheduling-service";
import { upsertPriorityPolicySchema } from "@/validators/scheduling";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("schedules:read");
    const policies = await listPriorityPolicies(actor);
    return ok({ policies });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("schedules:manage");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = upsertPriorityPolicySchema.parse(body);
    const policy = await upsertPriorityPolicy(input, actor);
    return ok({ policy });
  } catch (error) {
    return handleApiError(error);
  }
}
