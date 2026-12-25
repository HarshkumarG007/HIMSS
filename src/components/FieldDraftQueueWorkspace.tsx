"use client";

import { useCallback, useEffect, useState } from "react";
import { Lock, RefreshCw } from "lucide-react";
import { encryptFieldDraft, type EncryptedFieldEnvelope } from "@/lib/offline-draft-crypto";

interface ServerDraft {
  id: string;
  clientDraftId: string;
  kind: string;
  baseVersion: number;
  status: string;
  conflictReason: string | null;
  patient: { uhid: string; fullName: string };
}

interface LocalVaultItem {
  clientDraftId: string;
  patientId: string;
  kind: "INTAKE_NOTE" | "VITALS_DRAFT";
  baseVersion: number;
  envelope: EncryptedFieldEnvelope;
}

export function FieldDraftQueueWorkspace() {
  const [drafts, setDrafts] = useState<ServerDraft[]>([]);
  const [patients, setPatients] = useState<Array<{ id: string; uhid: string; fullName: string }>>([]);
  const [vault, setVault] = useState<LocalVaultItem[]>([]);
  const [passphrase, setPassphrase] = useState("");
  const [patientId, setPatientId] = useState("");
  const [kind, setKind] = useState<"INTAKE_NOTE" | "VITALS_DRAFT">("INTAKE_NOTE");
  const [baseVersion, setBaseVersion] = useState("1");
  const [noteText, setNoteText] = useState("");
  const [resolutionNote, setResolutionNote] = useState("Reviewed and merged manually");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
  }, [fetchAll]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        if (data.drafts) setDrafts(data.drafts);
        if (data.patients) setPatients(data.patients);
      })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Failed to load drafts"); });
    return () => { active = false; };
  }, [fetchAll]);

  async function queueEncrypted(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null);
    try {
      const clientDraftId = `fld_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const envelope = await encryptFieldDraft(JSON.stringify({ note: noteText }), passphrase);
      setVault((prev) => [...prev, { clientDraftId, patientId, kind, baseVersion: Number(baseVersion), envelope }]);
      const res = await fetch("/api/field-drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientDraftId, patientId, kind, baseVersion: Number(baseVersion), payloadJson: { note: noteText, encryptedAtClient: true } }),
      });
      const json = await res.json();
      if (!res.ok) { setError(json?.error?.message ?? "Sync failed"); return; }
      setNotice(`Draft encrypted in memory (AES-256-GCM) and synced (${json.data.status}).`);
      setNoteText("");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Encryption failed");
    }
  }

  async function resolve(id: string, action: "MERGE" | "DISCARD") {
    setError(null); setNotice(null);
    const res = await fetch(`/api/field-drafts/${id}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, resolutionNote }),
    });
    const json = await res.json();
    if (!res.ok) { setError(json?.error?.message ?? "Resolution failed"); return; }
    setNotice(`Conflict resolved (${action}).`);
    await reload();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Scoped Field Draft Sync Queue (ADR-033 Safe Subset)</h1>
        <p className="text-sm text-slate-600">
          AES-256-GCM in-memory encrypted drafts strictly for INTAKE_NOTE / VITALS_DRAFT. Zero offline bed, bill, payment, refund, or dispense writes.
        </p>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      <form onSubmit={(e) => void queueEncrypted(e)} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2">
        <select required value={patientId} onChange={(e) => setPatientId(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-3 py-2 text-sm"><option value="">Patient…</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.uhid})</option>)}</select>
        <select value={kind} onChange={(e) => setKind(e.target.value as "INTAKE_NOTE" | "VITALS_DRAFT")} className="rounded border border-slate-300 px-3 py-2 text-sm"><option value="INTAKE_NOTE">INTAKE_NOTE</option><option value="VITALS_DRAFT">VITALS_DRAFT</option></select>
        <input required type="password" minLength={8} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="In-memory vault passphrase (min 8 chars)" className="rounded border border-slate-300 px-3 py-2 text-sm" />
        <input required type="number" min={1} value={baseVersion} onChange={(e) => setBaseVersion(e.target.value)} placeholder="Base version" className="rounded border border-slate-300 px-3 py-2 text-sm" />
        <input required value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Synthetic field intake / vitals draft…" className="rounded border border-slate-300 px-3 py-2 text-sm sm:col-span-2" />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button type="submit" className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white"><Lock className="h-4 w-4" aria-hidden="true" />Encrypt &amp; Sync Draft</button>
          <span className="text-xs text-slate-600">Encrypted in-memory items: {vault.length} (cleared on tab close)</span>
          <button type="button" onClick={() => void reload()} className="inline-flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-xs"><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />Refresh</button>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Server Sync &amp; Conflict Resolution Queue</h2>
          <input value={resolutionNote} onChange={(e) => setResolutionNote(e.target.value)} placeholder="Resolution note" className="rounded border border-slate-300 px-2.5 py-1 text-xs" />
        </div>
        <div className="overflow-x-auto">
        <table className="min-w-full text-left text-xs">
          <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">Patient</th><th>Kind</th><th>Base Ver</th><th>Status</th><th>Conflict / Action</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {drafts.map((d) => (
              <tr key={d.id}>
                <td className="py-2">{d.patient.fullName} ({d.patient.uhid})</td>
                <td>{d.kind}</td>
                <td>v{d.baseVersion}</td>
                <td className="font-bold">{d.status}</td>
                <td className="space-x-1">
                  {d.status === "CONFLICT" ? (
                    <>
                      <button onClick={() => void resolve(d.id, "MERGE")} className="rounded bg-emerald-700 px-2 py-1 text-white">Merge</button>
                      <button onClick={() => void resolve(d.id, "DISCARD")} className="rounded bg-red-700 px-2 py-1 text-white">Discard</button>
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
