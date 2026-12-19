import type { NextRequest } from "next/server";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { requireKioskDevice } from "@/lib/kiosk-auth";
import { kioskRegisterAndIssueToken } from "@/services/patient-access-service";
import { kioskBookSchema } from "@/validators/patient-access";

export async function POST(request: NextRequest) {
  try {
    const device = await requireKioskDevice(request);
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = kioskBookSchema.parse(body);
    const result = await kioskRegisterAndIssueToken(device, input);
    return ok(result, result.replayed ? 200 : 201);
  } catch (error) {
    return handleApiError(error);
  }
}
