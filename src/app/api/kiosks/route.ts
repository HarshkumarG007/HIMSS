import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import {
  DEFAULT_MAX_JSON_BYTES,
  created,
  handleApiError,
  ok,
  readJsonBody,
} from "@/lib/api-response";
import { createKioskDevice, listKioskDevices } from "@/services/queue-service";
import { createKioskDeviceSchema } from "@/validators/queue";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("schedules:read");
    const devices = await listKioskDevices(actor);
    return ok({ devices });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("kiosks:manage");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = createKioskDeviceSchema.parse(body);
    const result = await createKioskDevice(input, actor);
    return created(result);
  } catch (error) {
    return handleApiError(error);
  }
}
