import type { NextRequest } from "next/server";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import {
  requirePlatformOwner,
  setPlatformGlobalLockdown,
} from "@/services/platform-governance-service";
import { platformLockdownSchema } from "@/validators/platform-governance";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const principal = await requirePlatformOwner();
    const parsed = platformLockdownSchema.parse(await readJsonBody(request));
    const lockdown = await setPlatformGlobalLockdown(principal, parsed);
    return ok({ lockdown });
  } catch (error) {
    return handleApiError(error);
  }
}
