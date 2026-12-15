import { requireRole } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { listAuditLogs } from "@/services/dashboard-service";

export async function GET() {
  try {
    await requireRole(["ADMIN"]);
    const logs = await listAuditLogs();
    return ok({ logs });
  } catch (error) {
    return handleApiError(error);
  }
}
