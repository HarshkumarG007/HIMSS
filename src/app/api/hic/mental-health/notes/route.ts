import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import {
  createMentalHealthNote,
  listMentalHealthNotes,
} from "@/services/mental-health-service";
import { createMentalHealthNoteSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:mental_health_read");
    const patientId = request.nextUrl.searchParams.get("patientId") ?? undefined;
    const exportMode = request.nextUrl.searchParams.get("export") === "true";
    const notes = await listMentalHealthNotes(
      actor,
      patientId,
      exportMode ? "MH_NOTE_EXPORT" : "MH_NOTE_READ"
    );
    return ok({ notes });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:mental_health_write");
    const body = await readJsonBody(request);
    const parsed = createMentalHealthNoteSchema.parse(body);
    const note = await createMentalHealthNote(parsed, actor);
    return created({ note });
  } catch (error) {
    return handleApiError(error);
  }
}
