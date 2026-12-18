import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { updateUser } from "@/services/user-service";
import { updateUserSchema } from "@/validators/auth";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("users:manage");
    const { id } = await params;
    const body = await readJsonBody(request);
    const parsed = updateUserSchema.parse(body);
    const user = await updateUser(id, parsed, actor);
    return ok({ user });
  } catch (error) {
    return handleApiError(error);
  }
}
