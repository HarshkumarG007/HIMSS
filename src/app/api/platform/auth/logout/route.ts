import { handleApiError, ok } from "@/lib/api-response";
import { clearPlatformSessionCookie } from "@/lib/platform-security/auth";
import {
  getAuthenticatedPlatformPrincipal,
  revokePlatformSession,
} from "@/services/platform-governance-service";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const principal = await getAuthenticatedPlatformPrincipal();
    if (principal) {
      await revokePlatformSession(principal, principal.sessionId).catch(() => undefined);
    }
    await clearPlatformSessionCookie();
    return ok({ loggedOut: true });
  } catch (error) {
    return handleApiError(error);
  }
}
