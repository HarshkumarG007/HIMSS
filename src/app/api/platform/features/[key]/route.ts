import type { NextRequest } from "next/server";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import {
  requirePlatformOwner,
  updatePlatformFeaturePolicy,
} from "@/services/platform-governance-service";
import { updateFeaturePolicySchema } from "@/validators/platform-governance";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ key: string }> }
) {
  try {
    const principal = await requirePlatformOwner();
    const { key } = await context.params;
    const parsed = updateFeaturePolicySchema.parse(await readJsonBody(request));
    const policy = await updatePlatformFeaturePolicy(principal, key, parsed);
    return ok({ policy });
  } catch (error) {
    return handleApiError(error);
  }
}
