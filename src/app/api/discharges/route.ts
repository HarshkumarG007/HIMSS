import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { created, handleApiError, ok } from "@/lib/api-response";
import { listDischarges, processDischarge } from "@/services/discharge-service";
import { createDischargeSchema } from "@/validators/discharge";

export async function GET(request: NextRequest) {
  try {
    await requireRole(["ADMIN", "RECEPTION"]);
    const q = request.nextUrl.searchParams.get("q") ?? undefined;
    const discharges = await listDischarges({ q });
    return ok({ discharges });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN", "RECEPTION"]);
    const body = await request.json();
    const parsed = createDischargeSchema.parse(body);
    const result = await processDischarge(parsed, actor);
    return created(result);
  } catch (error) {
    return handleApiError(error);
  }
}
