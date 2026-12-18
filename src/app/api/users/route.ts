import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createUser, listUsers } from "@/services/user-service";
import { parseListPagination } from "@/validators/common";
import { createUserSchema } from "@/validators/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("users:manage");
    const pagination = request?.nextUrl
      ? parseListPagination(request.nextUrl.searchParams, 100)
      : undefined;
    const users = await listUsers(actor, pagination);
    return ok({ users });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("users:manage");
    const body = await readJsonBody(request);
    const parsed = createUserSchema.parse(body);
    const user = await createUser(parsed, actor);
    return created({ user });
  } catch (error) {
    return handleApiError(error);
  }
}
