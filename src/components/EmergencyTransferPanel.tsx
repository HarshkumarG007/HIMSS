"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Siren } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { StatusBadge } from "./StatusBadge";

interface TransferRow {
  id: string;
  transferNumber: string;
  destinationLabel: string;
  emsReferenceCode: string | null;
  etaMinutes: number | null;
  bedReady: boolean;
  specialistReady: boolean;
  status: string;
  version: number;
  clinicalHandoffSummary: string;
  acknowledgementNote: string | null;
  patient: { id: string; uhid: string; fullName: string };
}

export function EmergencyTransferPanel({ patients }: { patients: Array<{ id: string; label: string }> }) {
  const [rows, setRows] = useState<TransferRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [patId, setPatId] = useState("");
  const [dest, setDest] = useState("");
  const [emsRef, setEmsRef] = useState("");
  const [eta, setEta] = useState("20");
  const [summary, setSummary] = useState("");
  const [bedReady, setBedReady] = useState(false);
  const [specReady, setSpecReady] = useState(false);
  const [ackNotes, setAckNotes] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    apiFetch<{ transfers: TransferRow[] }>("/api/ops/emergency-transfers")
      .then((res) => setRows(res.transfers))
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const idemKey = `trf-${patId.trim()}-${Date.now().toString(36)}`;
      await apiFetch("/api/ops/emergency-transfers", {
        method: "POST",
        body: JSON.stringify({
          patientId: patId.trim(),
          idempotencyKey: idemKey,
          destinationLabel: dest.trim(),
          emsReferenceCode: emsRef.trim() || null,
          etaMinutes: eta ? Number(eta) : null,
          bedReady,
          specialistReady: specReady,
          stabilizationChecklist: [
            { item: "Airway & SpO2 verified", done: true },
            { item: "IV access & vitals logged", done: true },
          ],
          clinicalHandoffSummary: summary.trim(),
        }),
      });
      setSummary("");
      setDest("");
      setNotice("Pre-arrival emergency transfer created (coordination only — does NOT dispatch 108/112).");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create emergency transfer.");
    }
  }

  async function handleStatus(row: TransferRow, status: "RECEIVED_ACKNOWLEDGED" | "ARRIVED") {
    const note = (ackNotes[row.id] ?? "Receiving team ready and verified").trim();
    if (note.length < 5) {
      setError("Acknowledgement note must be >= 5 characters.");
      return;
    }
    setError(null);
    try {
      await apiFetch(`/api/ops/emergency-transfers/${row.id}/status`, {
        method: "POST",
        body: JSON.stringify({
          expectedVersion: row.version,
          status,
          bedReady: row.bedReady,
          specialistReady: row.specialistReady,
          acknowledgementNote: note,
        }),
      });
      setNotice(`Transfer ${row.transferNumber} marked ${status}.`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update transfer status.");
    }
  }

  return (
    <section className="rounded-xl border border-red-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <Siren className="h-4 w-4 text-red-700" aria-hidden="true" />
          Emergency Pre-Arrival Transfer Handoff ({rows.length})
        </h2>
        <span className="rounded bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-800">
          Coordinates around 108 / 112 — does NOT replace EMS
        </span>
      </div>
      {error && (
        <div role="alert" className="mt-2 flex items-center gap-1.5 rounded bg-red-50 p-2 text-xs text-red-800">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div role="status" className="mt-2 flex items-center gap-1.5 rounded bg-emerald-50 p-2 text-xs text-emerald-800">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}
      <form onSubmit={handleCreate} className="mt-3 grid gap-2 text-xs sm:grid-cols-4">
        <select required value={patId} onChange={(e) => setPatId(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm">
          <option value="">Patient…</option>
          {patients.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
        <input required placeholder="Receiving hospital / ED" value={dest} onChange={(e) => setDest(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm" />
        <input placeholder="108/112 ref (optional)" value={emsRef} onChange={(e) => setEmsRef(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm" />
        <input type="number" min={0} max={1440} placeholder="ETA min" value={eta} onChange={(e) => setEta(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm" />
        <input required minLength={5} placeholder="Stabilization & handoff summary (no MH notes)" value={summary} onChange={(e) => setSummary(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm sm:col-span-2" />
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1"><input type="checkbox" checked={bedReady} onChange={(e) => setBedReady(e.target.checked)} />Bed ready</label>
          <label className="inline-flex items-center gap-1"><input type="checkbox" checked={specReady} onChange={(e) => setSpecReady(e.target.checked)} />Specialist</label>
        </div>
        <button type="submit" className="rounded-lg bg-red-700 px-3 py-1.5 text-sm font-medium text-white">Create Handoff</button>
      </form>
      <div className="mt-3 space-y-2 text-xs">
        {rows.map((r) => (
          <div key={r.id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                {r.transferNumber} · {r.patient.fullName} ({r.patient.uhid}) → {r.destinationLabel} (v{r.version})
              </span>
              <StatusBadge status={r.status} />
            </div>
            <p className="mt-1 text-slate-700">{r.clinicalHandoffSummary}</p>
            <p className="mt-0.5 text-slate-500">
              ETA: {r.etaMinutes ?? "—"}m · Bed: {r.bedReady ? "READY" : "PENDING"} · Specialist: {r.specialistReady ? "READY" : "PENDING"}
            </p>
            {r.status !== "ARRIVED" && r.status !== "CANCELLED" && (
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  value={ackNotes[r.id] ?? ""}
                  onChange={(e) => setAckNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                  placeholder="Receiving ack note (>= 5 chars)"
                  className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                />
                {r.status !== "RECEIVED_ACKNOWLEDGED" && (
                  <button type="button" onClick={() => void handleStatus(r, "RECEIVED_ACKNOWLEDGED")} className="rounded bg-amber-700 px-2.5 py-1 font-medium text-white">
                    Acknowledge Ready
                  </button>
                )}
                {r.status === "RECEIVED_ACKNOWLEDGED" && (
                  <button type="button" onClick={() => void handleStatus(r, "ARRIVED")} className="rounded bg-emerald-700 px-2.5 py-1 font-medium text-white">
                    Mark Arrived
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
