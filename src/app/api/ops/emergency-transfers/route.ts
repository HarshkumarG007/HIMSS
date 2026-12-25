import type { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth";
import { created, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { createEmergencyTransferSchema } from "@/validators/slice16b-emergency-ops";
import {
  createEmergencyTransfer,
  listEmergencyTransfers,
} from "@/services/emergency-ops-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("emergency:transfer_manage");
    return ok(await listEmergencyTransfers(actor));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission("emergency:transfer_manage");
    const parsed = createEmergencyTransferSchema.parse(await readJsonBody(request));
    const res = await createEmergencyTransfer(parsed, actor);
    return res.idempotentReplay ? ok(res) : created(res);
  } catch (error) {
    return handleApiError(error);
  }
}
