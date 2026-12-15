import { requireAuth } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";

export async function GET() {
  try {
    const user = await requireAuth();
    return ok({ user });
  } catch (error) {
    return handleApiError(error);
  }
}
