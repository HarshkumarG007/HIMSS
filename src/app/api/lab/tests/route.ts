import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createLabTestSchema } from "@/validators/lab";
import { createLabTest, listLabTests } from "@/services/lab-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requirePermission("lab:read");
    return ok(await listLabTests(user));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requirePermission("lab:manage");
    const input = createLabTestSchema.parse(await readJsonBody(request));
    return created(await createLabTest(input, user));
  } catch (err) {
    return handleApiError(err);
  }
}
