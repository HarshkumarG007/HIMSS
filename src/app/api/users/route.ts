import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { created, handleApiError, ok } from "@/lib/api-response";
import { createUser, listUsers } from "@/services/user-service";
import { createUserSchema } from "@/validators/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireRole(["ADMIN"]);
    const users = await listUsers();
    return ok({ users });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = createUserSchema.parse(body);
    const user = await createUser(parsed, actor.id);
    return created({ user });
  } catch (error) {
    return handleApiError(error);
  }
}
