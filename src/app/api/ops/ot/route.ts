import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createOtBookingSchema } from "@/validators/hospital-ops";
import { createOtBooking, listOtBookings } from "@/services/hospital-ops-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requirePermission("admissions:read");
    return ok(await listOtBookings(user));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("wards:manage");
    const input = createOtBookingSchema.parse(await readJsonBody(request));
    return created(await createOtBooking(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
