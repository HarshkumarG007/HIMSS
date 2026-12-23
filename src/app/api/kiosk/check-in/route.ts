import type { NextRequest } from "next/server";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { requireKioskDevice } from "@/lib/kiosk-auth";
import { kioskCheckInByCode } from "@/services/patient-access-service";
import { kioskCheckInSchema } from "@/validators/patient-access";

export async function POST(request: NextRequest) {
  try {
    const device = await requireKioskDevice(request);
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = kioskCheckInSchema.parse(body);
    const result = await kioskCheckInByCode(device, input.accessCode);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
