import { after, type NextRequest } from "next/server";
import { extractClientIp } from "@/lib/rate-limit";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { requestPasswordReset } from "@/services/password-reset-service";
import { passwordResetRequestSchema } from "@/validators/password-reset";

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request, AUTH_MAX_JSON_BYTES);
    const { email } = passwordResetRequestSchema.parse(body);
    const clientIp = extractClientIp(request);

    const result = await requestPasswordReset({
      email,
      clientIp,
      requestOrigin: request.nextUrl.origin,
      scheduleDelivery: (task) => after(task),
    });

    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
