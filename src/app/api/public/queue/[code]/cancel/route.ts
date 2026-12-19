import type { NextRequest } from "next/server";
import { handleApiError, ok } from "@/lib/api-response";
import { extractClientIp } from "@/lib/rate-limit";
import { cancelPublicTokenByCode } from "@/services/patient-access-service";
import { publicCodeParamSchema } from "@/validators/queue";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const ip = extractClientIp(request);
    const { code } = await context.params;
    const cleanCode = publicCodeParamSchema.parse(code);
    const result = await cancelPublicTokenByCode(cleanCode, ip);
    return ok(result);
  } catch (error) {
    return handleApiError(error);
  }
}
