import type { NextRequest } from "next/server";
import { handleApiError, ok } from "@/lib/api-response";
import { listPublicAvailableSlots } from "@/services/patient-access-service";
import { publicSlotsQuerySchema } from "@/validators/patient-access";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const params = publicSlotsQuerySchema.parse({
      facilityCode: request.nextUrl.searchParams.get("facilityCode") ?? "",
      date: request.nextUrl.searchParams.get("date") ?? undefined,
      departmentId: request.nextUrl.searchParams.get("departmentId") ?? undefined,
      doctorId: request.nextUrl.searchParams.get("doctorId") ?? undefined,
    });
    const data = await listPublicAvailableSlots(params);
    return ok(data, 200, undefined, {
      "Cache-Control": "public, s-maxage=2, stale-while-revalidate=5",
    });
  } catch (error) {
    return handleApiError(error);
  }
}
