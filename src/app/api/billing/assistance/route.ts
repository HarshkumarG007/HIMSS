import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createAssistanceSchema } from "@/validators/slice16b-affordability";
import {
  createAssistanceApplication,
  listAssistanceApplications,
} from "@/services/affordability-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("affordability:manage");
    return ok(await listAssistanceApplications(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("affordability:manage");
    const parsed = createAssistanceSchema.parse(await readJsonBody(request));
    return created(await createAssistanceApplication(parsed, actor));
  } catch (error) {
    return handleApiError(error);
  }
}
