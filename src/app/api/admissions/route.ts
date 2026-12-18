import type { NextRequest } from "next/server";
import type { AdmissionStatus } from "@/generated/prisma/client";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createAdmission, listAdmissions } from "@/services/ward-admission-service";
import { parseListPagination } from "@/validators/common";
import { createAdmissionSchema } from "@/validators/ward-bed";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("admissions:read");
    const sp = request.nextUrl.searchParams;
    const rawStatus = sp.get("status");
    const status =
      rawStatus === "ADMITTED" || rawStatus === "DISCHARGED"
        ? (rawStatus as AdmissionStatus)
        : undefined;
    const { page, limit } = parseListPagination(sp, 100);

    const admissions = await listAdmissions(
      {
        status,
        q: sp.get("q") ?? undefined,
        page,
        limit,
      },
      actor
    );
    return ok({ admissions });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("admissions:write");
    const body = await readJsonBody(request);
    const parsed = createAdmissionSchema.parse(body);
    const admission = await createAdmission(parsed, actor);
    return created({ admission });
  } catch (error) {
    return handleApiError(error);
  }
}
