import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { schemeScreenSchema } from "@/validators/slice16b-affordability";
import { screenInformationalSchemes } from "@/lib/affordability";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    await requirePermission("affordability:manage");
    const parsed = schemeScreenSchema.parse(await readJsonBody(request));
    return ok(screenInformationalSchemes(parsed));
  } catch (error) {
    return handleApiError(error);
  }
}
