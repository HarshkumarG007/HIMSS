"use client";

import { useCallback, useEffect, useState } from "react";
import { ConsentSignaturePad } from "./ConsentSignaturePad";

interface DpdpRow { id: string; requestNumber: string; patient: { uhid: string }; requestType: string; status: string; summary: string; retentionOverride: boolean; dueAt: string; }
interface BgRow { id: string; patient: { uhid: string }; scope: string; justification: string; status: string; requestedById: string; approvedById: string | null; }

export function PrivacyGovernanceWorkspace({
  canDpdp,
  canBreakGlass,
  currentUserId,
}: {
  canDpdp: boolean;
  canBreakGlass: boolean;
  currentUserId: string;
}) {
  const [dpdp, setDpdp] = useState<DpdpRow[]>([]);
  const [bg, setBg] = useState<BgRow[]>([]);
  const [patId, setPatId] = useState("");
  const [reqType, setReqType] = useState("ACCESS");
  const [summary, setSummary] = useState("");
  const [bgPatId, setBgPatId] = useState("");
  const [bgJust, setBgJust] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchAll = useCallback(async () => {
    const [dRes, bRes] = await Promise.all([
      canDpdp ? fetch("/api/privacy/requests", { cache: "no-store" }) : Promise.resolve(null),
      canBreakGlass ? fetch("/api/hic/mental-health/break-glass", { cache: "no-store" }) : Promise.resolve(null),
    ]);
    return {
      dpdp: dRes && dRes.ok ? ((await dRes.json()).data ?? []) : null,
      bg: bRes && bRes.ok ? ((await bRes.json()).data ?? []) : null,
    };
  }, [canDpdp, canBreakGlass]);

  const reload = useCallback(async () => {
    const data = await fetchAll();
    if (data.dpdp) setDpdp(data.dpdp);
    if (data.bg) setBg(data.bg);
  }, [fetchAll]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        if (data.dpdp) setDpdp(data.dpdp);
        if (data.bg) setBg(data.bg);
      })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Failed to load privacy queue"); });
    return () => { active = false; };
  }, [fetchAll]);

  async function postJson(url: string, body: Record<string, unknown>, msg: string) {
    setError(null); setNotice(null);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json();
    if (!res.ok) { setError(json?.error?.message ?? "Request failed"); return; }
    setNotice(msg);
    await reload();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">DPDP Data-Rights Queue &amp; Dual-Approval Break-Glass</h1>
        <p className="text-sm text-slate-600">Metadata-only governance — zero standing clinical-record or MentalHealthNote read rights granted to PRIVACY_OFFICER.</p>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      {canDpdp && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold">Data Principal Requests (DPDP Act 2023 Draft Workflow)</h2>
          <form className="mt-3 grid gap-2 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void postJson("/api/privacy/requests", { patientId: patId, requestType: reqType, summary }, "DPDP request logged."); }}>
            <input required value={patId} onChange={(e) => setPatId(e.target.value)} placeholder="Patient ID" className="rounded border border-slate-300 px-2 py-1.5 text-sm font-mono" />
            <select value={reqType} onChange={(e) => setReqType(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm"><option value="ACCESS">ACCESS</option><option value="CORRECTION">CORRECTION</option><option value="ERASURE">ERASURE</option><option value="NOMINATION">NOMINATION</option></select>
            <input required value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Request summary" className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <button type="submit" className="rounded bg-teal-700 px-3 py-1.5 text-sm font-medium text-white">Log Request</button>
          </form>
          <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">Ref #</th><th>UHID</th><th>Type</th><th>Status</th><th>Due</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{dpdp.map((r) => <tr key={r.id}><td className="py-2 font-mono">{r.requestNumber}</td><td className="font-mono">{r.patient.uhid}</td><td>{r.requestType}</td><td className="font-bold">{r.status}</td><td>{r.dueAt.slice(0, 10)}</td></tr>)}</tbody>
          </table>
          </div>
        </section>
      )}

      {canBreakGlass && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold">Dual-Approval Mental-Health Break-Glass Queue (requester ≠ approver in PostgreSQL)</h2>
          <form className="mt-3 grid gap-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void postJson("/api/hic/mental-health/break-glass", { patientId: bgPatId, justification: bgJust }, "Break-glass request queued for second approver."); }}>
            <input required value={bgPatId} onChange={(e) => setBgPatId(e.target.value)} placeholder="Patient ID" className="rounded border border-slate-300 px-2 py-1.5 text-sm font-mono" />
            <input required minLength={10} value={bgJust} onChange={(e) => setBgJust(e.target.value)} placeholder="Emergency clinical justification (>=10 chars)" className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <button type="submit" className="rounded bg-red-800 px-3 py-1.5 text-sm font-medium text-white">Request Break-Glass</button>
          </form>
          <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">UHID</th><th>Scope</th><th>Status</th><th>Action</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {bg.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 font-mono">{r.patient.uhid}</td>
                  <td>{r.scope}</td>
                  <td className="font-bold">{r.status}</td>
                  <td className="space-x-1">
                    {r.status === "PENDING_SECOND_APPROVAL" && r.requestedById !== currentUserId ? (
                      <>
                        <button onClick={() => void postJson(`/api/hic/mental-health/break-glass/${r.id}/decide`, { decision: "APPROVED", decisionNote: "Independently reviewed emergency justification" }, "Approved by second reviewer.")} className="rounded bg-emerald-700 px-2 py-1 text-white">Approve</button>
                        <button onClick={() => void postJson(`/api/hic/mental-health/break-glass/${r.id}/decide`, { decision: "REJECTED", decisionNote: "Rejected after privacy officer review" }, "Rejected.")} className="rounded bg-slate-700 px-2 py-1 text-white">Reject</button>
                      </>
                    ) : (
                      <span className="text-slate-500">{r.requestedById === currentUserId ? "Awaiting another approver" : r.status}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>
      )}

      <ConsentSignaturePad />
    </div>
  );
}
