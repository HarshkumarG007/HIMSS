import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, readJsonBody } from "@/lib/api-response";
import { createBed } from "@/services/ward-admission-service";
import { createBedSchema } from "@/validators/ward-bed";

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("wards:manage");
    const body = await readJsonBody(request);
    const parsed = createBedSchema.parse(body);
    const bed = await createBed(parsed, actor);
    return created({ bed });
  } catch (error) {
    return handleApiError(error);
  }
}
