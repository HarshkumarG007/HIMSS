/**
 * Zero-cost in-process operational telemetry formatter (Prometheus text 0.0.4).
 * Does NOT ship to any paid vendor or replace a 180-day CERT-In India SIEM.
 */

export interface OperationalMetricsSnapshot {
  uptimeSeconds: number;
  dbPingMs: number;
  forcedRlsTablesConfigured: number;
  demoExternalBlocked: boolean;
  pendingOutboxEvents: number;
  deadLetterOutboxEvents: number;
  openDpdpRequests: number;
  pendingBreakGlassRequests: number;
}

export function formatPrometheusMetrics(s: OperationalMetricsSnapshot): string {
  return [
    "# HELP hospitalos_uptime_seconds Process uptime in seconds",
    "# TYPE hospitalos_uptime_seconds gauge",
    `hospitalos_uptime_seconds ${Math.max(0, Math.round(s.uptimeSeconds))}`,
    "# HELP hospitalos_db_ping_ms Latency of lightweight PostgreSQL ping",
    "# TYPE hospitalos_db_ping_ms gauge",
    `hospitalos_db_ping_ms ${Math.max(0, Math.round(s.dbPingMs * 100) / 100)}`,
    "# HELP hospitalos_demo_external_blocked 1 if outbound external integrations are blocked at server boundary",
    "# TYPE hospitalos_demo_external_blocked gauge",
    `hospitalos_demo_external_blocked ${s.demoExternalBlocked ? 1 : 0}`,
    "# HELP hospitalos_outbox_events Number of tenant-scoped integration outbox events by status",
    "# TYPE hospitalos_outbox_events gauge",
    `hospitalos_outbox_events{status="PENDING"} ${s.pendingOutboxEvents}`,
    `hospitalos_outbox_events{status="DEAD_LETTER"} ${s.deadLetterOutboxEvents}`,
    "# HELP hospitalos_dpdp_requests_open Open DPDP data principal requests in active facility",
    "# TYPE hospitalos_dpdp_requests_open gauge",
    `hospitalos_dpdp_requests_open ${s.openDpdpRequests}`,
    "# HELP hospitalos_break_glass_pending Pending dual-approval break-glass requests in active facility",
    "# TYPE hospitalos_break_glass_pending gauge",
    `hospitalos_break_glass_pending ${s.pendingBreakGlassRequests}`,
    "",
  ].join("\n");
}
