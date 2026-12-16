import { requirePermission } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { listAuditLogs } from "@/services/dashboard-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requirePermission("audit:read");
    const logs = await listAuditLogs();
    return ok({ logs });
  } catch (error) {
    return handleApiError(error);
  }
}
