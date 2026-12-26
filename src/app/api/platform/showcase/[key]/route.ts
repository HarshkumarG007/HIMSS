import type { NextRequest } from "next/server";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { runShowcaseSimulation } from "@/lib/platform-showcase";
import { requirePlatformOwner } from "@/services/platform-governance-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ key: string }> }
) {
  try {
    await requirePlatformOwner();
    const { key } = await context.params;
    const body = await readJsonBody(request).catch(() => ({}));
    const result = runShowcaseSimulation(key, body);
    return ok({ moduleKey: key, syntheticOnly: true, databaseWrites: false, result });
  } catch (error) {
    return handleApiError(error);
  }
}
