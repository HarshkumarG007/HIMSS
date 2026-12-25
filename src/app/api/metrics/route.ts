import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import { withTenantRead } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/tenant";
import { isDemoExternalDispatchBlocked } from "@/lib/reality/demo-enforcement";
import { formatPrometheusMetrics } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePermission("audit:read");
    const tenant = requireTenantContext(actor);
    const start = Date.now();
    const counts = await withTenantRead(tenant, async (tx) => {
      await tx.$queryRaw`SELECT 1`;
      const [pendingOutboxEvents, deadLetterOutboxEvents, openDpdpRequests, pendingBreakGlassRequests] =
        await Promise.all([
          tx.integrationOutboxEvent.count({ where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, status: "PENDING" } }),
          tx.integrationOutboxEvent.count({ where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, status: "DEAD_LETTER" } }),
          tx.dataPrincipalRequest.count({ where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, status: "OPEN" } }),
          tx.breakGlassRequest.count({ where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, status: "PENDING_SECOND_APPROVAL" } }),
        ]);
      return { pendingOutboxEvents, deadLetterOutboxEvents, openDpdpRequests, pendingBreakGlassRequests };
    });
    const text = formatPrometheusMetrics({
      uptimeSeconds: process.uptime(),
      dbPingMs: Date.now() - start,
      forcedRlsTablesConfigured: 81,
      demoExternalBlocked: isDemoExternalDispatchBlocked(),
      ...counts,
    });
    return new NextResponse(text, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
