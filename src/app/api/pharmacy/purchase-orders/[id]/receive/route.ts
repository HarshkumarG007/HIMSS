import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, readJsonBody } from "@/lib/api-response";
import { receiveGoodsSchema } from "@/validators/pharmacy";
import { receivePurchaseOrderGoods } from "@/services/pharmacy-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("pharmacy:manage");
    const { id } = await context.params;
    const input = receiveGoodsSchema.parse(await readJsonBody(request));
    return created(await receivePurchaseOrderGoods(id, input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
