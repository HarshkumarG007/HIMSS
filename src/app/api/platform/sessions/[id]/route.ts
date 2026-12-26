import type { NextRequest } from "next/server";
import { handleApiError, ok } from "@/lib/api-response";
import {
  requirePlatformPrincipal,
  revokePlatformSession,
} from "@/services/platform-governance-service";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const principal = await requirePlatformPrincipal();
    const { id } = await context.params;
    const result = await revokePlatformSession(principal, id);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
