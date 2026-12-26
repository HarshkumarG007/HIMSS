import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { assertHospitalFeatureEnabled } from "@/lib/platform-security/runtime-gate";
import { created, handleApiError, readJsonBody } from "@/lib/api-response";
import { recordLabResultSchema } from "@/validators/lab";
import { recordLabResult } from "@/services/lab-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("lab:manage");
    await assertHospitalFeatureEnabled("lis_laboratory", { organizationId: user.organizationId, actorRole: user.role });
    const { id } = await context.params;
    const input = recordLabResultSchema.parse(await readJsonBody(request));
    return created(await recordLabResult(id, input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
