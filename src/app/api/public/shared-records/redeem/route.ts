import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, readJsonBody } from "@/lib/api-response";
import { enforceClientIpRateLimit, extractClientIp } from "@/lib/rate-limit";
import {
  PROTOTYPE_MODE_HEADER,
  PROTOTYPE_MODE_HEADER_VALUE,
} from "@/lib/reality/demo-enforcement";
import { redeemSharedHealthRecordToken } from "@/services/shared-record-redeem-service";

export const dynamic = "force-dynamic";

const redeemShareBodySchema = z
  .object({
    token: z.string().trim().min(10).max(128),
  })
  .strict();

const NO_STORE_SHARE_HEADERS = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  [PROTOTYPE_MODE_HEADER]: PROTOTYPE_MODE_HEADER_VALUE,
};

/**
 * POST /api/public/shared-records/redeem
 * Token travels strictly in the JSON body (never URL path/query) to prevent log/Referer leakage.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = extractClientIp(request);
    await enforceClientIpRateLimit(ip, "shared_record_redeem", 20, 60_000);
    const parsed = redeemShareBodySchema.parse(await readJsonBody(request, 2048));
    const data = await redeemSharedHealthRecordToken(parsed.token);
    return NextResponse.json({ data }, { status: 200, headers: NO_STORE_SHARE_HEADERS });
  } catch (error) {
    const res = handleApiError(error);
    res.headers.set("Cache-Control", "no-store, private");
    res.headers.set("Pragma", "no-cache");
    res.headers.set("Referrer-Policy", "no-referrer");
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    return res;
  }
}
