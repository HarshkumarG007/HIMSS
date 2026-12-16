import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { created, handleApiError, ok } from "@/lib/api-response";
import { listConsultations, saveConsultation } from "@/services/consultation-service";
import { createConsultationSchema } from "@/validators/consultation";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireRole(["ADMIN", "DOCTOR"]);
    const consultations = await listConsultations(actor);
    return ok({ consultations });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN", "DOCTOR"]);
    const body = await request.json();
    const parsed = createConsultationSchema.parse(body);
    const consultation = await saveConsultation(parsed, actor);
    return created({ consultation });
  } catch (error) {
    return handleApiError(error);
  }
}
