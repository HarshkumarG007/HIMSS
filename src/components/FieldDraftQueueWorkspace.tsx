"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Lock, RefreshCw, ShieldAlert, Trash2, UploadCloud, Wifi, WifiOff } from "lucide-react";
import {
  BLOCKED_OFFLINE_WORKFLOWS,
  MAX_AUTO_RETRY_ATTEMPTS,
  computeRetryBackoffMs,
  createIndexedDbVaultStorage,
  saveEncryptedDraftToVault,
  summarizeVaultHealth,
  syncEncryptedVaultQueue,
  type AllowedFieldDraftKind,
  type EncryptedVaultRecord,
} from "@/lib/offline-draft-vault";

interface ServerDraft {
  id: string;
  clientDraftId: string;
  kind: string;
  baseVersion: number;
  status: string;
  conflictReason: string | null;
  patient: { uhid: string; fullName: string };
}

export function FieldDraftQueueWorkspace() {
  const storage = useMemo(() => createIndexedDbVaultStorage(), []);
  const [drafts, setDrafts] = useState<ServerDraft[]>([]);
  const [patients, setPatients] = useState<Array<{ id: string; uhid: string; fullName: string }>>([]);
  const [vault, setVault] = useState<EncryptedVaultRecord[]>([]);
  const [vaultAvailable, setVaultAvailable] = useState(true);
  const [passphrase, setPassphrase] = useState("");
  const [patientId, setPatientId] = useState("");
  const [kind, setKind] = useState<AllowedFieldDraftKind>("INTAKE_NOTE");
  const [baseVersion, setBaseVersion] = useState("1");
  const [noteText, setNoteText] = useState("");
  const [resolutionNote, setResolutionNote] = useState("Reviewed and merged manually");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isOnline = useSyncExternalStore(
    (onStoreChange) => {
      window.addEventListener("online", onStoreChange);
      window.addEventListener("offline", onStoreChange);
      return () => {
        window.removeEventListener("online", onStoreChange);
        window.removeEventListener("offline", onStoreChange);
      };
    },
    () => navigator.onLine,
    () => true
  );

  const vaultHealth = useMemo(() => summarizeVaultHealth(vault), [vault]);

  const loadLocalVault = useCallback(async () => {
    try {
      const rows = await storage.list();
      setVault(rows);
      setVaultAvailable(true);
    } catch {
      setVaultAvailable(false);
    }
  }, [storage]);

  const fetchAll = useCallback(async () => {
    const [dRes, pRes] = await Promise.all([
      fetch("/api/field-drafts", { cache: "no-store" }),
      fetch("/api/patients?limit=50", { cache: "no-store" }),
    ]);
    const [dj, pj] = await Promise.all([dRes.json(), pRes.json()]);
    return {
      drafts: dRes.ok ? (dj.data ?? []) : null,
      patients: pRes.ok ? (pj.data?.patients ?? []) : null,
    };
  }, []);

  const reload = useCallback(async () => {
    const data = await fetchAll();
    if (data.drafts) setDrafts(data.drafts);
    if (data.patients) setPatients(data.patients);
    await loadLocalVault();
  }, [fetchAll, loadLocalVault]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        if (data.drafts) setDrafts(data.drafts);
        if (data.patients) setPatients(data.patients);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Failed to load drafts");
      });
    storage
      .list()
      .then((rows) => {
        if (!active) return;
        setVault(rows);
        setVaultAvailable(true);
      })
      .catch(() => {
        if (active) setVaultAvailable(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAll, storage]);

  const sendDraftPayload = useCallback(
    async (payload: {
      clientDraftId: string;
      patientId: string;
      kind: AllowedFieldDraftKind;
      baseVersion: number;
      payloadJson: { note: string; encryptedAtClient: true };
    }) => {
      try {
        const res = await fetch("/api/field-drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => ({}));
        return {
          ok: res.ok,
          statusText: res.statusText,
          errorMessage: json?.error?.message as string | undefined,
        };
      } catch (err) {
        return {
          ok: false,
          errorMessage: err instanceof Error ? err.message : "Network unavailable (queued locally).",
        };
      }
    },
    []
  );

  async function queueEncrypted(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const clientDraftId = `fld_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const saved = await saveEncryptedDraftToVault(storage, {
        clientDraftId,
        patientId,
        kind,
        baseVersion: Number(baseVersion),
        noteText,
        passphrase,
      });
      const result = await sendDraftPayload({
        clientDraftId: saved.clientDraftId,
        patientId: saved.patientId,
        kind: saved.kind,
        baseVersion: saved.baseVersion,
        payloadJson: { note: noteText.trim(), encryptedAtClient: true },
      });
      if (result.ok) {
        await storage.remove(saved.clientDraftId);
        setNotice("Draft encrypted with AES-256-GCM, synced to server, and cleared from local vault.");
      } else {
        await storage.put({
          ...saved,
          attempts: 1,
          lastError: result.errorMessage ?? result.statusText ?? "Sync queued locally.",
        });
        setNotice("Encrypted ciphertext saved in local IndexedDB vault for retry (zero plaintext stored).");
      }
      setNoteText("");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Encryption failed");
    }
  }

  async function retryPendingSync() {
    setError(null);
    setNotice(null);
    try {
      const result = await syncEncryptedVaultQueue(storage, passphrase, sendDraftPayload);
      setVault(result.remaining);
      setNotice(
        `Retry finished: ${result.synced} synced & cleared, ${result.failed} remaining encrypted locally.`
      );
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Vault retry failed");
    }
  }

  async function wipeLocalVault() {
    setError(null);
    setNotice(null);
    try {
      await storage.clear();
      setVault([]);
      setNotice("All local encrypted draft envelopes wiped from IndexedDB.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to wipe local vault");
    }
  }

  async function resolve(id: string, action: "MERGE" | "DISCARD") {
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/field-drafts/${id}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, resolutionNote }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Resolution failed");
      return;
    }
    setNotice(`Conflict resolved (${action}).`);
    await reload();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Scoped Field Draft Sync Queue (ADR-033 Safe Subset)
          </h1>
          <p className="text-sm text-slate-600">
            AES-256-GCM ciphertext-only IndexedDB vault strictly for INTAKE_NOTE / VITALS_DRAFT. Zero
            plaintext stored at rest; zero offline bed, bill, payment, refund, or dispense writes.
          </p>
        </div>
        <div
          role="status"
          aria-live="polite"
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
            isOnline
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-amber-300 bg-amber-100 text-amber-950"
          }`}
        >
          {isOnline ? (
            <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {isOnline ? "Network Online" : "Offline Mode — Vault Queuing Only"}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-sm">
          <p className="font-semibold text-slate-900">Sync Health Dashboard (Zero-PHI Metadata)</p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <div>
              <p className="text-slate-500">Pending</p>
              <p className="font-mono text-sm font-bold text-slate-900">{vaultHealth.pendingCount}</p>
            </div>
            <div>
              <p className="text-slate-500">Retrying</p>
              <p className="font-mono text-sm font-bold text-amber-800">{vaultHealth.retryingCount}</p>
            </div>
            <div>
              <p className="text-slate-500">Manual Review</p>
              <p className={`font-mono text-sm font-bold ${vaultHealth.exhaustedCount > 0 ? "text-red-700" : "text-slate-900"}`}>
                {vaultHealth.exhaustedCount}
              </p>
            </div>
          </div>
          {vaultHealth.nextRetryAtIso && (
            <p className="mt-2 font-mono text-[11px] text-slate-500">
              Suggested next retry (capped exponential backoff): {vaultHealth.nextRetryAtIso}
            </p>
          )}
          {vaultHealth.maxAttemptsReached && (
            <p className="mt-1 font-medium text-red-700">
              One or more envelopes reached {MAX_AUTO_RETRY_ATTEMPTS} attempts; review passphrase or resolve manually.
            </p>
          )}
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50/60 p-4 text-xs text-red-950 shadow-sm">
          <p className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
            Blocked From Offline Queuing (Live PostgreSQL 18 Required)
          </p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-red-900">
            {BLOCKED_OFFLINE_WORKFLOWS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
      {!vaultAvailable && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          IndexedDB is unavailable in this browser context; offline ciphertext persistence is disabled.
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      <form
        onSubmit={(e) => void queueEncrypted(e)}
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2"
      >
        <select
          required
          value={patientId}
          onChange={(e) => setPatientId(e.target.value)}
          className="w-full min-w-0 rounded border border-slate-300 px-3 py-2 text-sm"
        >
          <option value="">Patient…</option>
          {patients.map((p) => (
            <option key={p.id} value={p.id}>
              {p.fullName} ({p.uhid})
            </option>
          ))}
        </select>
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as AllowedFieldDraftKind)}
          className="w-full min-w-0 rounded border border-slate-300 px-3 py-2 text-sm"
        >
          <option value="INTAKE_NOTE">INTAKE_NOTE</option>
          <option value="VITALS_DRAFT">VITALS_DRAFT</option>
        </select>
        <input
          required
          type="password"
          minLength={8}
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          placeholder="Vault passphrase (min 8 chars, never stored)"
          className="w-full min-w-0 rounded border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          required
          type="number"
          min={1}
          value={baseVersion}
          onChange={(e) => setBaseVersion(e.target.value)}
          placeholder="Base version"
          className="w-full min-w-0 rounded border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          required
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          placeholder="Synthetic field intake / vitals draft…"
          className="w-full min-w-0 rounded border border-slate-300 px-3 py-2 text-sm sm:col-span-2"
        />
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white"
          >
            <Lock className="h-4 w-4" aria-hidden="true" />
            Encrypt &amp; Sync Draft
          </button>
          <button
            type="button"
            disabled={vault.length === 0}
            onClick={() => void retryPendingSync()}
            className="inline-flex items-center gap-1.5 rounded border border-teal-700 px-3 py-2 text-xs font-medium text-teal-800 disabled:opacity-50"
          >
            <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
            Retry Vault ({vault.length})
          </button>
          <button
            type="button"
            disabled={vault.length === 0}
            onClick={() => void wipeLocalVault()}
            className="inline-flex items-center gap-1.5 rounded border border-red-300 px-3 py-2 text-xs font-medium text-red-700 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Wipe Vault
          </button>
          <button
            type="button"
            onClick={() => void reload()}
            className="inline-flex items-center gap-1 rounded border border-slate-300 px-3 py-2 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        </div>
      </form>

      {vault.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 shadow-sm">
          <h2 className="mb-2 text-sm font-semibold text-amber-950">
            Local Encrypted Queue (Ciphertext Only — DEMO Device Vault)
          </h2>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-xs">
              <thead className="border-b border-amber-200 uppercase text-amber-900">
                <tr>
                  <th className="py-1.5 pr-3">Draft ID</th>
                  <th className="pr-3">Kind</th>
                  <th className="pr-3">Base Ver</th>
                  <th className="pr-3">Attempts</th>
                  <th className="pr-3">Backoff</th>
                  <th>Last Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-amber-100">
                {vault.map((v) => (
                  <tr key={v.clientDraftId}>
                    <td className="py-1.5 pr-3 font-mono">{v.clientDraftId}</td>
                    <td className="pr-3">{v.kind}</td>
                    <td className="pr-3">v{v.baseVersion}</td>
                    <td className="pr-3">
                      {v.attempts}/{MAX_AUTO_RETRY_ATTEMPTS}
                    </td>
                    <td className="pr-3 font-mono">
                      {v.attempts > 0 ? `${Math.round(computeRetryBackoffMs(v.attempts) / 1000)}s` : "ready"}
                    </td>
                    <td>{v.lastError ?? "Encrypted pending sync"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Server Sync &amp; Conflict Resolution Queue</h2>
          <input
            value={resolutionNote}
            onChange={(e) => setResolutionNote(e.target.value)}
            placeholder="Resolution note"
            className="w-full min-w-0 rounded border border-slate-300 px-2.5 py-1 text-xs sm:w-auto"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 uppercase text-slate-600">
              <tr>
                <th className="py-2">Patient</th>
                <th>Kind</th>
                <th>Base Ver</th>
                <th>Status</th>
                <th>Conflict / Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {drafts.map((d) => (
                <tr key={d.id}>
                  <td className="py-2">
                    {d.patient.fullName} ({d.patient.uhid})
                  </td>
                  <td>{d.kind}</td>
                  <td>v{d.baseVersion}</td>
                  <td className="font-bold">{d.status}</td>
                  <td className="space-x-1">
                    {d.status === "CONFLICT" ? (
                      <>
                        <button
                          onClick={() => void resolve(d.id, "MERGE")}
                          className="rounded bg-emerald-700 px-2 py-1 text-white"
                        >
                          Manual Merge
                        </button>
                        <button
                          onClick={() => void resolve(d.id, "DISCARD")}
                          className="rounded bg-red-700 px-2 py-1 text-white"
                        >
                          Server Wins (Discard)
                        </button>
                      </>
                    ) : (
                      <span className="text-slate-500">{d.conflictReason ?? "OK"}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
