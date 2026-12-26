import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createPurchaseOrderSchema } from "@/validators/pharmacy";
import { createPurchaseOrder, listPurchaseOrders } from "@/services/pharmacy-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requirePermission("pharmacy:read");
    await assertHospitalFeatureEnabled("pharmacy_supply_chain", { organizationId: user.organizationId, actorRole: user.role });
    return ok(await listPurchaseOrders(user));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("pharmacy:manage");
    await assertHospitalFeatureEnabled("pharmacy_supply_chain", { organizationId: user.organizationId, actorRole: user.role });
    const input = createPurchaseOrderSchema.parse(await readJsonBody(request));
    return created(await createPurchaseOrder(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
