import type { NextRequest } from "next/server";
import { clearSessionCookie } from "@/lib/auth";
import { extractClientIp } from "@/lib/rate-limit";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { confirmPasswordReset } from "@/services/password-reset-service";
import { passwordResetConfirmSchema } from "@/validators/password-reset";

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request, AUTH_MAX_JSON_BYTES);
    const { token, newPassword } = passwordResetConfirmSchema.parse(body);
    const clientIp = extractClientIp(request);

    const result = await confirmPasswordReset({
      token,
      newPassword,
      clientIp,
    });

    // F-09: Proactively clear browser session cookies alongside server-side sessionVersion bump.
    await clearSessionCookie();
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
