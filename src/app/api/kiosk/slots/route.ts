import type { NextRequest } from "next/server";
import { handleApiError, ok } from "@/lib/api-response";
import { requireKioskDevice } from "@/lib/kiosk-auth";
import { listKioskSlots } from "@/services/patient-access-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const device = await requireKioskDevice(request);
    const date = request.nextUrl.searchParams.get("date") ?? undefined;
    const data = await listKioskSlots(device, date);
    return ok(data);
  } catch (error) {
    return handleApiError(error);
  }
}
