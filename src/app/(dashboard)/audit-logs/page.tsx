"use client";

import { useEffect, useState } from "react";
import { ShieldAlert, AlertCircle } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { formatDateTime } from "@/lib/format";
import { StatusBadge } from "@/components/StatusBadge";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface AuditRecord {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  createdAt: string;
  actor: { id: string; name: string; email: string; role: string } | null;
}

export default function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ logs: AuditRecord[] }>("/api/audit-logs")
      .then((d) => setLogs(d.logs))
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load audit logs")
      )
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <ShieldAlert className="h-6 w-6 text-teal-700" />
          <span>Security &amp; Override Audit Logs</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Immutable log of sensitive Admin actions and pending-dues discharge overrides.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <SkeletonTable rows={5} label="Loading audit entries..." />
        ) : logs.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">
            No audit events recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Timestamp</th>
                  <th scope="col" className="px-4 py-3 font-medium">Actor</th>
                  <th scope="col" className="px-4 py-3 font-medium">Action</th>
                  <th scope="col" className="px-4 py-3 font-medium">Target</th>
                  <th scope="col" className="px-4 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      {log.actor ? (
                        <>
                          <p className="font-medium text-slate-900">{log.actor.name}</p>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span className="text-xs text-slate-500">
                              {log.actor.email}
                            </span>
                            <StatusBadge status={log.actor.role} />
                          </div>
                        </>
                      ) : (
                        <>
                          <p className="font-medium text-slate-700">
                            Unauthenticated Client
                          </p>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span className="text-xs text-slate-500">
                              {String(log.details?.attemptedEmail ?? "anonymous")}
                            </span>
                            <StatusBadge status="ANONYMOUS" />
                          </div>
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-800">
                      {log.action}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {log.entityType}:{log.entityId.slice(0, 8)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {JSON.stringify(log.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
