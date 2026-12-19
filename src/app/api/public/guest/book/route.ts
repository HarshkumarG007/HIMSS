import type { NextRequest } from "next/server";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { extractClientIp } from "@/lib/rate-limit";
import { bookRemoteGuestAppointment } from "@/services/patient-access-service";
import { remoteGuestBookSchema } from "@/validators/patient-access";

export async function POST(request: NextRequest) {
  try {
    const ip = extractClientIp(request);
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = remoteGuestBookSchema.parse(body);
    const result = await bookRemoteGuestAppointment(ip, input);
    return ok(result, result.replayed ? 200 : 201);
  } catch (error) {
    return handleApiError(error);
  }
}
