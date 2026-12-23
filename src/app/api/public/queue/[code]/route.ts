import { NextResponse, type NextRequest } from "next/server";
import { handleApiError } from "@/lib/api-response";
import { notFound } from "@/lib/errors";
import { getPublicTokenTrackerByCode } from "@/services/queue-service";
import { publicCodeParamSchema } from "@/validators/queue";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const cleanCode = publicCodeParamSchema.parse(code);
    const tracker = await getPublicTokenTrackerByCode(cleanCode);
    if (!tracker) {
      throw notFound("Token tracking code not found");
    }

    const headers = {
      "Cache-Control": "private, no-cache",
      "X-Content-Type-Options": "nosniff",
      ETag: tracker.etag,
    };
    const ifNoneMatch = request.headers.get("if-none-match")?.trim();
    if (ifNoneMatch && ifNoneMatch === tracker.etag) {
      return new NextResponse(null, { status: 304, headers });
    }
    return NextResponse.json({ data: tracker }, { status: 200, headers });
  } catch (error) {
    return handleApiError(error);
  }
}
