"use client";

import { useCallback, useEffect, useState } from "react";
import { ActionBoardPanel } from "./ActionBoardPanel";

interface OutboxRow { id: string; adapter: string; eventType: string; status: string; retryCount: number; lastError: string | null; }
interface CodeRow { system: string; code: string; display: string; category: string; }

export function ObservabilityWorkspace({
  canMetrics,
  canOutbox,
  canActionBoard,
}: {
  canMetrics: boolean;
  canOutbox: boolean;
  canActionBoard: boolean;
}) {
  const [metricsText, setMetricsText] = useState("");
  const [outbox, setOutbox] = useState<OutboxRow[]>([]);
  const [openapiJson, setOpenapiJson] = useState("");
  const [codeKind, setCodeKind] = useState("diagnosis");
  const [codeQ, setCodeQ] = useState("");
  const [codes, setCodes] = useState<CodeRow[]>([]);

  const fetchAll = useCallback(async () => {
    const [mRes, oRes, aRes] = await Promise.all([
      canMetrics ? fetch("/api/metrics", { cache: "no-store" }) : Promise.resolve(null),
      canOutbox ? fetch("/api/interoperability/outbox", { cache: "no-store" }) : Promise.resolve(null),
      fetch("/api/openapi", { cache: "no-store" }),
    ]);
    return {
      metricsText: mRes && mRes.ok ? await mRes.text() : "",
      outbox: oRes && oRes.ok ? ((await oRes.json()).data ?? []) : [],
      openapiJson: aRes.ok ? JSON.stringify((await aRes.json()).data, null, 2) : "",
    };
  }, [canMetrics, canOutbox]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        setMetricsText(data.metricsText);
        setOutbox(data.outbox);
        setOpenapiJson(data.openapiJson);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [fetchAll]);

  async function searchCodes() {
    const res = await fetch(`/api/codes/search?type=${encodeURIComponent(codeKind)}&q=${encodeURIComponent(codeQ)}`, { cache: "no-store" });
    if (res.ok) setCodes((await res.json()).data?.results ?? []);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Telemetry, Action Board, Interop Outbox &amp; Code Lookup</h1>
        <p className="text-sm text-slate-600">Zero-cost in-process observability, proactive zero-PHI action board, dead-letter gateway queue (DEMO_NOOP in preview), OpenAPI 3.1 summary, and starter ICD/LOINC/INN lookup.</p>
      </div>

      {canActionBoard && <ActionBoardPanel />}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">Starter Clinical Code Lookup (Zero-Cost Subset)</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <select value={codeKind} onChange={(e) => setCodeKind(e.target.value)} className="rounded border border-slate-300 px-2.5 py-1.5 text-sm">
            <option value="diagnosis">Diagnoses (ICD starter)</option>
            <option value="lab">Lab Tests (LOINC starter)</option>
            <option value="drug">Generics (INN starter)</option>
          </select>
          <input value={codeQ} onChange={(e) => setCodeQ(e.target.value)} placeholder="Search code or term…" className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
          <button type="button" onClick={() => void searchCodes()} className="rounded bg-teal-700 px-3 py-1.5 text-sm font-medium text-white">Search</button>
        </div>
        <ul className="mt-3 divide-y divide-slate-100 text-xs">
          {codes.map((c) => <li key={c.code} className="py-1.5"><span className="font-mono font-semibold">{c.code}</span> — {c.display} <span className="text-slate-500">({c.system} · {c.category})</span></li>)}
        </ul>
      </section>

      {canOutbox && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold">Interoperability Gateway Outbox</h2>
          <div className="mt-2 overflow-x-auto">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">Adapter</th><th>Event</th><th>Status</th><th>Retries</th><th>Last Error</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{outbox.map((o) => <tr key={o.id}><td className="py-2 font-mono">{o.adapter}</td><td>{o.eventType}</td><td className="font-bold">{o.status}</td><td>{o.retryCount}</td><td>{o.lastError ?? "—"}</td></tr>)}</tbody>
          </table>
          </div>
        </section>
      )}

      {canMetrics && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold">Prometheus Metrics Snapshot (Not a 180-Day SIEM)</h2>
          <pre className="mt-2 max-h-60 overflow-auto rounded bg-slate-950 p-3 text-xs text-emerald-200">{metricsText || "Loading metrics…"}</pre>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">OpenAPI 3.1 Summary</h2>
        <pre className="mt-2 max-h-64 overflow-auto rounded bg-slate-950 p-3 text-xs text-sky-200">{openapiJson || "Loading spec…"}</pre>
      </section>
    </div>
  );
}
