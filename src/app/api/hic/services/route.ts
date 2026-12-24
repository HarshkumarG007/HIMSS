import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import {
  createCareService,
  listCareServices,
  seedDefaultCareServices,
} from "@/services/hic-service";
import { createCareServiceSchema } from "@/validators/hic";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("hic:read");
    const services = await listCareServices(actor);
    return ok({ services });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("hic:credentials_manage");
    const body = await readJsonBody(request, undefined, true);
    if (
      body &&
      typeof body === "object" &&
      "initializeDefaults" in body &&
      (body as { initializeDefaults?: unknown }).initializeDefaults === true
    ) {
      const services = await seedDefaultCareServices(actor);
      return created({ services });
    }
    const parsed = createCareServiceSchema.parse(body);
    const service = await createCareService(parsed, actor);
    return created({ service });
  } catch (error) {
    return handleApiError(error);
  }
}
