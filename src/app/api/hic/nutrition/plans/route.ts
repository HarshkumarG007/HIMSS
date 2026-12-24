import type { NextRequest } from "next/server";
import type { CareServiceCategory } from "@/generated/prisma/client";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createCarePlan, listCarePlans } from "@/services/hic-clinical-service";
import { badRequest } from "@/lib/errors";
import { careServiceCategorySchema, createCarePlanSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:read");
    const patientId = request.nextUrl.searchParams.get("patientId") ?? undefined;
    const rawCat = request.nextUrl.searchParams.get("serviceCategory");
    let serviceCategory: CareServiceCategory | undefined;
    if (rawCat !== null) {
      const parsedCat = careServiceCategorySchema.safeParse(rawCat);
      if (!parsedCat.success) {
        throw badRequest("Invalid serviceCategory filter");
      }
      serviceCategory = parsedCat.data;
    }
    const plans = await listCarePlans(actor, { patientId, serviceCategory });
    return ok({ plans });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:plans_write");
    const body = await readJsonBody(request);
    const parsed = createCarePlanSchema.parse(body);
    const plan = await createCarePlan(parsed, actor);
    return created({ plan });
  } catch (error) {
    return handleApiError(error);
  }
}
