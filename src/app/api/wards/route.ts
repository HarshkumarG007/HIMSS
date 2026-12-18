import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createWard, listWardsWithBeds } from "@/services/ward-admission-service";
import { parseListPagination } from "@/validators/common";
import { createWardSchema } from "@/validators/ward-bed";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("wards:read");
    const pagination = request?.nextUrl
      ? parseListPagination(request.nextUrl.searchParams, 100)
      : undefined;
    const wards = await listWardsWithBeds(actor, pagination);
    return ok({ wards });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("wards:manage");
    const body = await readJsonBody(request);
    const parsed = createWardSchema.parse(body);
    const ward = await createWard(parsed, actor);
    return created({ ward });
  } catch (error) {
    return handleApiError(error);
  }
}
