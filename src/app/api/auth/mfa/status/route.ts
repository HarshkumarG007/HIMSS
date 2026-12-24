import { requireAuth } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { getUserMfaStatus } from "@/services/mfa-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireAuth();
    const status = await getUserMfaStatus(user.id, user.role);
    return ok(status);
  } catch (error) {
    return handleApiError(error);
  }
}
