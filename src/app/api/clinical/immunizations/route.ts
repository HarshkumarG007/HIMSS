import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createImmunizationSchema } from "@/validators/complete-prototype";
import { createImmunizationRecord, listImmunizations } from "@/services/extended-clinical-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("patients:read");
    return ok(await listImmunizations(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("clinical:icu_write");
    const parsed = createImmunizationSchema.parse(await readJsonBody(request));
    return created(await createImmunizationRecord(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
