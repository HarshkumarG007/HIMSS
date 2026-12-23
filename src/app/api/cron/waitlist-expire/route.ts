import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { API_SECURITY_HEADERS, handleApiError, ok } from "@/lib/api-response";
import { runScheduledWaitlistExpiryAllFacilities } from "@/services/waitlist-service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function verifyCronAuthorization(request: NextRequest): NextResponse | null {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (secret.length < 16) {
    return NextResponse.json(
      {
        error: {
          code: "CRON_NOT_CONFIGURED",
          message: "Automated waitlist cron endpoint is disabled because CRON_SECRET is not configured",
        },
      },
      { status: 503, headers: API_SECURITY_HEADERS }
    );
  }

  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Valid cron bearer token required" } },
      { status: 401, headers: API_SECURITY_HEADERS }
    );
  }

  const providedHash = createHash("sha256")
    .update(header.slice("Bearer ".length).trim(), "utf8")
    .digest();
  const expectedHash = createHash("sha256").update(secret, "utf8").digest();
  if (!timingSafeEqual(providedHash, expectedHash)) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Invalid cron bearer token" } },
      { status: 401, headers: API_SECURITY_HEADERS }
    );
  }
  return null;
}

function cronStatusFromSummary(summary: {
  facilitiesScanned: number;
  facilitiesFailed: number;
}): number {
  if (summary.facilitiesFailed === 0) return 200;
  if (summary.facilitiesScanned > 0 && summary.facilitiesFailed >= summary.facilitiesScanned) {
    return 503;
  }
  return 207;
}

export async function GET(request: NextRequest) {
  const authError = verifyCronAuthorization(request);
  if (authError) return authError;
  try {
    const summary = await runScheduledWaitlistExpiryAllFacilities();
    return ok(summary, cronStatusFromSummary(summary));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  const authError = verifyCronAuthorization(request);
  if (authError) return authError;
  try {
    const summary = await runScheduledWaitlistExpiryAllFacilities();
    return ok(summary, cronStatusFromSummary(summary));
  } catch (error) {
    return handleApiError(error);
  }
}
