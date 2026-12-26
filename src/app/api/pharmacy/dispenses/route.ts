import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { dispenseMedicationSchema } from "@/validators/pharmacy";
import { dispenseMedication, listPharmacyDispenses } from "@/services/pharmacy-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await requirePermission("pharmacy:read");
    await assertHospitalFeatureEnabled("pharmacy_supply_chain", { organizationId: user.organizationId, actorRole: user.role });
    const patientId = request.nextUrl.searchParams.get("patientId") ?? undefined;
    return ok(await listPharmacyDispenses(user, patientId));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("pharmacy:dispense");
    await assertHospitalFeatureEnabled("pharmacy_supply_chain", { organizationId: user.organizationId, actorRole: user.role });
    const input = dispenseMedicationSchema.parse(await readJsonBody(request));
    return created(await dispenseMedication(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
