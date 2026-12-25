import { requireAuth } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { buildOpenApiSpec } from "@/lib/openapi-spec";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    return ok(buildOpenApiSpec());
  } catch (error) {
    return handleApiError(error);
  }
}
