import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { badRequest } from "@/lib/errors";
import { isValidTenantId } from "@/lib/tenant";
import { acknowledgeClinicalAlertSchema } from "@/validators/slice16a-safety-continuity";
import { acknowledgeClinicalAlert } from "@/services/continuity-safety-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("clinical:alerts_manage");
    const { id } = await context.params;
    if (!isValidTenantId(id)) throw badRequest("Invalid clinical alert ID");
    const parsed = acknowledgeClinicalAlertSchema.parse(await readJsonBody(request));
    return ok(await acknowledgeClinicalAlert(id, parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
