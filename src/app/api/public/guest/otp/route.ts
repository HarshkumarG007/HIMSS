import type { NextRequest } from "next/server";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { extractClientIp } from "@/lib/rate-limit";
import { sendGuestVerificationChallenge } from "@/services/patient-access-service";
import { guestOtpRequestSchema } from "@/validators/patient-access";

export async function POST(request: NextRequest) {
  try {
    const ip = extractClientIp(request);
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = guestOtpRequestSchema.parse(body);
    const challenge = await sendGuestVerificationChallenge(ip, input);
    return ok(challenge);
  } catch (error) {
    return handleApiError(error);
  }
}
