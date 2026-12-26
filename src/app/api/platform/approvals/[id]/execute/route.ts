import type { NextRequest } from "next/server";
import { handleApiError, ok } from "@/lib/api-response";
import {
  executePlatformApprovalRequest,
  requirePlatformOwner,
} from "@/services/platform-governance-service";

export const dynamic = "force-dynamic";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const principal = await requirePlatformOwner();
    const { id } = await context.params;
    const result = await executePlatformApprovalRequest(principal, id);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
