import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createRecordShareGrantSchema } from "@/validators/slice17-ecosystem";
import { createRecordShareGrant, listRecordShareGrants } from "@/services/slice17-ecosystem-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("sharing:manage");
    return ok(await listRecordShareGrants(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("sharing:manage");
    const parsed = createRecordShareGrantSchema.parse(await readJsonBody(request));
    return created(await createRecordShareGrant(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
