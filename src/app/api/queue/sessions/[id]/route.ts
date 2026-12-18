import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { API_SECURITY_HEADERS, handleApiError, ok } from "@/lib/api-response";
import { getQueueSessionSnapshot } from "@/services/queue-service";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("queue:read");
    const { id } = await context.params;
    const snapshot = await getQueueSessionSnapshot(id, actor);
    const ifNoneMatch = request.headers.get("if-none-match")?.trim();
    const cacheHeaders = {
      ...API_SECURITY_HEADERS,
      "Cache-Control": "private, no-cache",
      ETag: snapshot.etag,
    };

    if (ifNoneMatch && ifNoneMatch === snapshot.etag) {
      return new NextResponse(null, { status: 304, headers: cacheHeaders });
    }
    return ok(snapshot, 200, undefined, {
      "Cache-Control": "private, no-cache",
      ETag: snapshot.etag,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
