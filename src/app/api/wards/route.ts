import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { created, handleApiError, ok } from "@/lib/api-response";
import { createWard, listWardsWithBeds } from "@/services/ward-admission-service";
import { createWardSchema } from "@/validators/ward-bed";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireRole(["ADMIN", "RECEPTION", "DOCTOR"]);
    const wards = await listWardsWithBeds(actor);
    return ok({ wards });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = createWardSchema.parse(body);
    const ward = await createWard(parsed);
    return created({ ward });
  } catch (error) {
    return handleApiError(error);
  }
}
