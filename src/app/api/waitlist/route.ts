import type { NextRequest } from "next/server";
import type { WaitlistStatus } from "@/generated/prisma/client";
import { requirePermission } from "@/lib/auth";
import { DEFAULT_MAX_JSON_BYTES, created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createWaitlistEntry, listWaitlistEntries } from "@/services/waitlist-service";
import { createWaitlistEntrySchema } from "@/validators/clinical-safety";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("waitlist:manage");
    const rawStatus = request.nextUrl.searchParams.get("status");
    const status =
      rawStatus && ["ACTIVE", "OFFERED", "ACCEPTED", "EXPIRED", "CANCELLED"].includes(rawStatus)
        ? (rawStatus as WaitlistStatus)
        : undefined;
    const date = request.nextUrl.searchParams.get("date") ?? undefined;
    const entries = await listWaitlistEntries({ status, date }, actor);
    return ok({ entries });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("waitlist:manage");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = createWaitlistEntrySchema.parse(body);
    const entry = await createWaitlistEntry(input, actor);
    return created({ entry });
  } catch (error) {
    return handleApiError(error);
  }
}
