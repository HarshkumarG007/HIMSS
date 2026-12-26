import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { API_SECURITY_HEADERS, handleApiError, ok } from "@/lib/api-response";
import {
  CONTENT_SHA256_HEADER,
  DOCUMENT_INTEGRITY_ALGO_HEADER,
  DOCUMENT_LEGAL_NOTICE_HEADER,
  DOCUMENT_LEGAL_NOTICE_VALUE,
  computeContentSha256Hex,
} from "@/lib/document-integrity";
import { formatOperationsIntelligenceCsv } from "@/lib/operations-math";
import {
  PROTOTYPE_MODE_HEADER,
  PROTOTYPE_MODE_HEADER_VALUE,
} from "@/lib/reality/demo-enforcement";
import { enforceActorRateLimit } from "@/lib/rate-limit";
import { getOperationsIntelligence } from "@/services/operations-intelligence-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission("reports:read");
    await enforceActorRateLimit(actor.id, "reports_intelligence", 30, 60_000);
    const rawDays = Number(request.nextUrl.searchParams.get("days") ?? "30");
    const windowDays = [7, 30, 90].includes(rawDays) ? rawDays : 30;
    const format = request.nextUrl.searchParams.get("format")?.trim().toLowerCase();
    const intelligence = await getOperationsIntelligence(windowDays, actor);

    if (format === "csv") {
      const csv = formatOperationsIntelligenceCsv(intelligence);
      const sha256 = computeContentSha256Hex(csv);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          ...API_SECURITY_HEADERS,
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="hospitalos-ops-intelligence-${windowDays}d-demo.csv"`,
          "X-Robots-Tag": "noindex, nofollow",
          "Referrer-Policy": "no-referrer",
          [PROTOTYPE_MODE_HEADER]: PROTOTYPE_MODE_HEADER_VALUE,
          [DOCUMENT_INTEGRITY_ALGO_HEADER]: "SHA-256",
          [CONTENT_SHA256_HEADER]: sha256,
          [DOCUMENT_LEGAL_NOTICE_HEADER]: DOCUMENT_LEGAL_NOTICE_VALUE,
        },
      });
    }

    return ok({ intelligence });
  } catch (error) {
    return handleApiError(error);
  }
}
