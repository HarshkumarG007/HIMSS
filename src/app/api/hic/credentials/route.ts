import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createCredential, listCredentials } from "@/services/hic-service";
import { createCredentialSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:read");
    const doctorId = request.nextUrl.searchParams.get("doctorId") ?? undefined;
    const credentials = await listCredentials(actor, doctorId);
    return ok({ credentials });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:credentials_manage");
    const body = await readJsonBody(request);
    const parsed = createCredentialSchema.parse(body);
    const credential = await createCredential(parsed, actor);
    return created({ credential });
  } catch (error) {
    return handleApiError(error);
  }
}
