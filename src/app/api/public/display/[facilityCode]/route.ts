import { NextResponse, type NextRequest } from "next/server";
import { handleApiError } from "@/lib/api-response";
import { notFound } from "@/lib/errors";
import { getPublicFacilityDisplayBoard } from "@/services/queue-service";
import { publicFacilityCodeSchema } from "@/validators/queue";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ facilityCode: string }> }
) {
  try {
    const { facilityCode } = await context.params;
    const cleanCode = publicFacilityCodeSchema.parse(facilityCode);
    const board = await getPublicFacilityDisplayBoard(cleanCode);
    if (!board) {
      throw notFound("Active facility display not found");
    }

    const headers = {
      "Cache-Control": "public, s-maxage=2, stale-while-revalidate=5",
      "X-Content-Type-Options": "nosniff",
      ETag: board.etag,
    };
    const ifNoneMatch = request.headers.get("if-none-match")?.trim();
    if (ifNoneMatch && ifNoneMatch === board.etag) {
      return new NextResponse(null, { status: 304, headers });
    }
    return NextResponse.json({ data: board }, { status: 200, headers });
  } catch (error) {
    return handleApiError(error);
  }
}
