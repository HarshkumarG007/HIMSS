import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createTariffItemSchema } from "@/validators/revenue-masters";
import { createTariffItem, listTariffItems } from "@/services/revenue-masters-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requirePermission("billing:read");
    return ok(await listTariffItems(user));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("billing:write");
    const input = createTariffItemSchema.parse(await readJsonBody(request));
    return created(await createTariffItem(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
