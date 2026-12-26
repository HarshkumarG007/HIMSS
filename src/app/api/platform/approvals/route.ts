import type { NextRequest } from "next/server";
import { created, handleApiError, readJsonBody } from "@/lib/api-response";
import {
  createPlatformApprovalRequest,
  requirePlatformPrincipal,
} from "@/services/platform-governance-service";
import { createPlatformApprovalSchema } from "@/validators/platform-governance";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const principal = await requirePlatformPrincipal();
    const parsed = createPlatformApprovalSchema.parse(await readJsonBody(request));
    const approval = await createPlatformApprovalRequest(principal, parsed);
    return created({ approval });
  } catch (error) {
    return handleApiError(error);
  }
}
