import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { mergeDuplicatePatients } from "@/services/clinical-safety-service";
import { mergePatientsSchema } from "@/validators/clinical-safety";

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("patients:merge");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = mergePatientsSchema.parse(body);
    const result = await mergeDuplicatePatients(input, actor);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
