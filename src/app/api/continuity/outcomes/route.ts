import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createProOutcomeSchema } from "@/validators/slice16a-safety-continuity";
import {
  listPatientReportedOutcomes,
  recordPatientReportedOutcome,
} from "@/services/continuity-safety-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("continuity:manage");
    return ok(await listPatientReportedOutcomes(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("continuity:manage");
    const parsed = createProOutcomeSchema.parse(await readJsonBody(request));
    return created(await recordPatientReportedOutcome(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
