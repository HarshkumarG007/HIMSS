import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createLabOrderSchema } from "@/validators/lab";
import { createLabOrder, listLabOrders } from "@/services/lab-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await requirePermission("lab:read");
    const patientId = request.nextUrl.searchParams.get("patientId") ?? undefined;
    return ok(await listLabOrders(user, patientId));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("lab:order");
    const input = createLabOrderSchema.parse(await readJsonBody(request));
    return created(await createLabOrder(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
