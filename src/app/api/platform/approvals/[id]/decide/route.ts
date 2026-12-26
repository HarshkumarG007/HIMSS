import type { NextRequest } from "next/server";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import {
  decidePlatformApprovalRequest,
  requirePlatformPrincipal,
} from "@/services/platform-governance-service";
import { decidePlatformApprovalSchema } from "@/validators/platform-governance";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const principal = await requirePlatformPrincipal();
    const { id } = await context.params;
    const parsed = decidePlatformApprovalSchema.parse(await readJsonBody(request));
    const approval = await decidePlatformApprovalRequest(principal, id, parsed);
    return ok({ approval });
  } catch (error) {
    return handleApiError(error);
  }
}
