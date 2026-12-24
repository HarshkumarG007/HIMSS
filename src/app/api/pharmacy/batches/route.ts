import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createPharmacyBatchSchema } from "@/validators/pharmacy";
import { createPharmacyBatch, listPharmacyBatches } from "@/services/pharmacy-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await requirePermission("pharmacy:read");
    const medicationId = request.nextUrl.searchParams.get("medicationId") ?? undefined;
    return ok(await listPharmacyBatches(user, medicationId));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("pharmacy:manage");
    const input = createPharmacyBatchSchema.parse(await readJsonBody(request));
    return created(await createPharmacyBatch(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
