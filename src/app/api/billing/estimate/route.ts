import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createCostEstimateSchema } from "@/validators/slice16b-affordability";
import { createCostEstimate, listCostEstimates } from "@/services/affordability-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("affordability:manage");
    return ok(await listCostEstimates(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("affordability:manage");
    const parsed = createCostEstimateSchema.parse(await readJsonBody(request));
    return created(await createCostEstimate(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
