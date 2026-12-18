"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ShieldAlert,
  AlertCircle,
  Download,
  ShieldCheck,
  CheckCircle2,
  KeyRound,
} from "lucide-react";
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

interface AuditExportManifest {
  metadata: {
    exportId: string;
    exportedAt: string;
    schemaVersion: string;
    chainAlgorithm: string;
    ordering: string;
    sourceRole: string;
    recordCount: number;
    chainStartAnchor: string;
    totalRecordsExact?: boolean;
    verificationCommand?: string;
  };
  integrity: {
    firstSeq: number | null;
    lastSeq: number | null;
    firstRecordId: string | null;
    lastRecordId: string | null;
    firstRecordHash: string | null;
    lastRecordHash: string | null;
    recordsSha256: string;
    manifestSha256: string;
  };
  signature: {
    algorithm: string;
    keyId: string | null;
    value: string | null;
  };
}

interface AuditExportSnapshot {
  exportId: string;
  filePrefix: string;
  jsonlContent: string;
  manifest: AuditExportManifest;
  publicKeyPem: string | null;
  keyCustody: {
    runtimeSigned: boolean;
    algorithm: string;
    note: string;
  };
  totalRecords: number;
  truncated: boolean;
  hasMore: boolean;
  nextCursor: string | null;
}

interface BrowserChainCheck {
  valid: boolean;
  checkedRecords: number;
  computedRecordsSha256: string;
  reason?: string;
}

async function sha256HexBrowser(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await window.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function verifySnapshotChainInBrowser(
  snapshot: AuditExportSnapshot
): Promise<BrowserChainCheck> {
  const computedRecordsSha256 = await sha256HexBrowser(snapshot.jsonlContent);
  if (computedRecordsSha256 !== snapshot.manifest.integrity.recordsSha256) {
    return {
      valid: false,
      checkedRecords: 0,
      computedRecordsSha256,
      reason: "records.jsonl SHA-256 mismatch against manifest",
    };
  }

  const lines = snapshot.jsonlContent
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length !== snapshot.manifest.metadata.recordCount) {
    return {
      valid: false,
      checkedRecords: lines.length,
      computedRecordsSha256,
      reason: "Line count mismatch against manifest recordCount",
    };
  }

  let expectedPrevHash = snapshot.manifest.metadata.chainStartAnchor;
  const startSeq = snapshot.manifest.integrity.firstSeq ?? 0;
  let lastRecordHash: string | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const parsed = JSON.parse(lines[i]) as {
      seq?: number;
      prevHash?: string;
      recordHash?: string;
    };
    if (parsed.seq !== startSeq + i) {
      return {
        valid: false,
        checkedRecords: i,
        computedRecordsSha256,
        reason: `Sequence gap at line ${i + 1}`,
      };
    }
    if (parsed.prevHash !== expectedPrevHash || !parsed.recordHash) {
      return {
        valid: false,
        checkedRecords: i,
        computedRecordsSha256,
        reason: `Hash chain break at line ${i + 1}`,
      };
    }
    expectedPrevHash = parsed.recordHash;
    lastRecordHash = parsed.recordHash;
  }

  if (lastRecordHash !== snapshot.manifest.integrity.lastRecordHash) {
    return {
      valid: false,
      checkedRecords: lines.length,
      computedRecordsSha256,
      reason: "Tail recordHash mismatch against manifest",
    };
  }

  return {
    valid: true,
    checkedRecords: lines.length,
    computedRecordsSha256,
  };
}

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export default function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<AuditExportSnapshot | null>(null);
  const [browserCheck, setBrowserCheck] = useState<BrowserChainCheck | null>(null);

  const refreshLogs = useCallback(async () => {
    try {
      const data = await apiFetch<{ logs: AuditRecord[] }>("/api/audit-logs");
      setLogs(data.logs);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit logs");
    }
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<{ logs: AuditRecord[] }>("/api/audit-logs")
      .then((data) => {
        if (!active) return;
        setLogs(data.logs);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load audit logs");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleGenerateExport(cursor?: string | null) {
    setExporting(true);
    setExportError(null);
    try {
      const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const result = await apiFetch<AuditExportSnapshot>(
        `/api/audit-logs/export${qs}`
      );
      setSnapshot(result);
      if (typeof window !== "undefined" && window.crypto?.subtle) {
        const verified = await verifySnapshotChainInBrowser(result);
        setBrowserCheck(verified);
      } else {
        setBrowserCheck(null);
      }
      await refreshLogs();
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : "Failed to generate tamper-evident audit export"
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
            <ShieldAlert className="h-6 w-6 text-teal-700" />
            <span>Security &amp; Override Audit Logs</span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Immutable log of sensitive Admin actions and pending-dues discharge overrides.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleGenerateExport()}
          disabled={exporting}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Download className="h-4 w-4 shrink-0" />
          <span>
            {exporting ? "Building Hash Chain..." : "Generate Audit Export"}
          </span>
        </button>
      </div>

      {exportError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{exportError}</span>
        </div>
      )}

      {snapshot && (
        <section
          aria-label="Tamper-evident audit export bundle"
          aria-live="polite"
          className="space-y-4 rounded-xl border border-teal-200 bg-teal-50/50 p-4 shadow-sm sm:p-5"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-teal-700" />
                <h2 className="text-base font-semibold text-slate-900">
                  Tamper-Evident Audit Bundle Ready
                </h2>
                <StatusBadge
                  status={
                    snapshot.keyCustody.runtimeSigned
                      ? snapshot.keyCustody.algorithm.toUpperCase()
                      : "UNSIGNED"
                  }
                />
              </div>
              <p className="text-xs text-slate-600">{snapshot.keyCustody.note}</p>
              {snapshot.truncated && (
                <p className="text-xs font-medium text-amber-800">
                  Batch contains {snapshot.manifest.metadata.recordCount} records out of{" "}
                  {snapshot.totalRecords} total records (UI export cap). Use &quot;Export Next Batch&quot; or CLI{" "}
                  <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
                    npm run audit:export
                  </code>{" "}
                  for full incremental checkpoints.
                </p>
              )}
            </div>

            {browserCheck && (
              <div
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                  browserCheck.valid
                    ? "border border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border border-red-200 bg-red-50 text-red-800"
                }`}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  {browserCheck.valid
                    ? `WebCrypto Verified (${browserCheck.checkedRecords} records)`
                    : browserCheck.reason ?? "Chain verification failed"}
                </span>
              </div>
            )}
          </div>

          <dl className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="font-medium text-slate-500">Export ID</dt>
              <dd className="mt-0.5 break-all font-mono text-slate-900">
                {snapshot.exportId}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Records Exported</dt>
              <dd className="mt-0.5 font-mono text-slate-900">
                {snapshot.manifest.metadata.recordCount} / {snapshot.totalRecords}
                {snapshot.manifest.metadata.totalRecordsExact === false ? " (approx)" : ""}
              </dd>
            </div>
            {snapshot.manifest.metadata.verificationCommand && (
              <div className="sm:col-span-2">
                <dt className="font-medium text-slate-500">Offline CLI Verification</dt>
                <dd className="mt-0.5 break-all font-mono text-slate-900">
                  {snapshot.manifest.metadata.verificationCommand}
                </dd>
              </div>
            )}
            <div>
              <dt className="font-medium text-slate-500">Records SHA-256</dt>
              <dd className="mt-0.5 break-all font-mono text-slate-900">
                {snapshot.manifest.integrity.recordsSha256}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Tail Record Hash</dt>
              <dd className="mt-0.5 break-all font-mono text-slate-900">
                {snapshot.manifest.integrity.lastRecordHash ?? "GENESIS_EMPTY"}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  `${snapshot.filePrefix}-records.jsonl`,
                  snapshot.jsonlContent,
                  "application/x-ndjson;charset=utf-8"
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-sm hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download records.jsonl</span>
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  `${snapshot.filePrefix}-manifest.json`,
                  `${JSON.stringify(snapshot.manifest, null, 2)}\n`,
                  "application/json;charset=utf-8"
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-sm hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download manifest.json</span>
            </button>
            {snapshot.publicKeyPem && (
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `${snapshot.filePrefix}-public-key.pem`,
                    snapshot.publicKeyPem!,
                    "application/x-pem-file;charset=utf-8"
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-sm hover:bg-slate-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Download public-key.pem</span>
              </button>
            )}
            {snapshot.nextCursor && (
              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleGenerateExport(snapshot.nextCursor)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 shadow-sm hover:bg-teal-100 disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export Next Batch (after #{snapshot.nextCursor})</span>
              </button>
            )}
          </div>
        </section>
      )}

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
