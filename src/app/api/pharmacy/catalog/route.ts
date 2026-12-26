import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createMedicationCatalogSchema } from "@/validators/pharmacy";
import { createMedicationCatalogItem, listMedicationCatalog } from "@/services/pharmacy-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await requirePermission("pharmacy:read");
    await assertHospitalFeatureEnabled("pharmacy_supply_chain", { organizationId: user.organizationId, actorRole: user.role });
    const q = request.nextUrl.searchParams.get("q") ?? undefined;
    return ok(await listMedicationCatalog(user, q));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("pharmacy:manage");
    await assertHospitalFeatureEnabled("pharmacy_supply_chain", { organizationId: user.organizationId, actorRole: user.role });
    const input = createMedicationCatalogSchema.parse(await readJsonBody(request));
    return created(await createMedicationCatalogItem(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
