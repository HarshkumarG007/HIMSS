import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, DEFAULT_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createRoom, listRooms } from "@/services/scheduling-service";
import { createRoomSchema } from "@/validators/scheduling";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("schedules:read");
    const rooms = await listRooms(actor);
    return ok({ rooms });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("schedules:manage");
    const body = await readJsonBody(request, DEFAULT_MAX_JSON_BYTES);
    const input = createRoomSchema.parse(body);
    const room = await createRoom(input, actor);
    return created({ room });
  } catch (error) {
    return handleApiError(error);
  }
}
