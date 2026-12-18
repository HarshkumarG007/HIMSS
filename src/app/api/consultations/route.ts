import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { listConsultations, saveConsultation } from "@/services/consultation-service";
import { parseListPagination } from "@/validators/common";
import { createConsultationSchema } from "@/validators/consultation";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("consultations:read");
    const pagination = request?.nextUrl
      ? parseListPagination(request.nextUrl.searchParams, 100)
      : undefined;
    const consultations = await listConsultations(actor, pagination);
    return ok({ consultations });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("consultations:write");
    const body = await readJsonBody(request);
    const parsed = createConsultationSchema.parse(body);
    const consultation = await saveConsultation(parsed, actor);
    return created({ consultation });
  } catch (error) {
    return handleApiError(error);
  }
}
