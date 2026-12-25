import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createIcuFlowsheetSchema } from "@/validators/complete-prototype";
import { createIcuFlowsheetEntry, listIcuFlowsheets } from "@/services/extended-clinical-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("admissions:read");
    return ok(await listIcuFlowsheets(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("clinical:icu_write");
    const parsed = createIcuFlowsheetSchema.parse(await readJsonBody(request));
    return created(await createIcuFlowsheetEntry(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
