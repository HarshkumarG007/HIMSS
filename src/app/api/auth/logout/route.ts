import { clearSessionCookie } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";

export async function POST() {
  try {
    await clearSessionCookie();
    return ok({ loggedOut: true });
  } catch (error) {
    return handleApiError(error);
  }
}
