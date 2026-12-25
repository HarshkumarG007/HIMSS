"use client";

import { useCallback, useEffect, useState } from "react";
import { formatDateTime } from "@/lib/format";

interface IcuRow { id: string; recordedAt: string; heartRateBpm: number | null; spo2Pct: number | null; gcsScore: number | null; ventilatorMode: string | null; alertLevel: string; patient: { uhid: string; fullName: string }; recordedBy: { name: string }; }
interface ImmunRow { id: string; vaccineName: string; doseNumber: number; lotNumber: string; administeredAt: string; patient: { uhid: string; fullName: string }; }
interface SurvRow { id: string; syndromeCode: string; diseaseLabel: string; classification: string; status: string; onsetDate: string; patient: { uhid: string; fullName: string }; }
interface Opt { id: string; label: string; }

export function ExtendedClinicalWorkspace({
  canIcuWrite,
  canSurveillance,
}: {
  canIcuWrite: boolean;
  canSurveillance: boolean;
}) {
  const [icu, setIcu] = useState<IcuRow[]>([]);
  const [immuns, setImmuns] = useState<ImmunRow[]>([]);
  const [cases, setCases] = useState<SurvRow[]>([]);
  const [admissions, setAdmissions] = useState<Opt[]>([]);
  const [patients, setPatients] = useState<Opt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [admId, setAdmId] = useState("");
  const [spo2, setSpo2] = useState("98");
  const [hr, setHr] = useState("76");
  const [gcs, setGcs] = useState("15");
  const [vent, setVent] = useState("");

  const [immPatId, setImmPatId] = useState("");
  const [vaccine, setVaccine] = useState("");
  const [lot, setLot] = useState("");

  const [survPatId, setSurvPatId] = useState("");
  const [synCode, setSynCode] = useState("A90");
  const [disLabel, setDisLabel] = useState("Dengue fever (demo)");

  const fetchAll = useCallback(async () => {
    const [iRes, mRes, pRes, aRes] = await Promise.all([
      fetch("/api/clinical/icu-flowsheets", { cache: "no-store" }),
      fetch("/api/clinical/immunizations", { cache: "no-store" }),
      fetch("/api/patients?limit=50", { cache: "no-store" }),
      fetch("/api/admissions?status=ADMITTED", { cache: "no-store" }),
    ]);
    const sRes = canSurveillance ? await fetch("/api/clinical/surveillance", { cache: "no-store" }) : null;
    const [ij, mj, pj, aj] = await Promise.all([iRes.json(), mRes.json(), pRes.json(), aRes.json()]);
    const sj = sRes && sRes.ok ? await sRes.json() : null;
    return {
      icu: iRes.ok ? (ij.data ?? []) : null,
      immuns: mRes.ok ? (mj.data ?? []) : null,
      cases: sj ? (sj.data ?? []) : null,
      patients: pRes.ok ? (pj.data?.patients ?? []).map((p: { id: string; uhid: string; fullName: string }) => ({ id: p.id, label: `${p.fullName} (${p.uhid})` })) : null,
      admissions: aRes.ok ? (aj.data?.admissions ?? aj.data ?? []).map((a: { id: string; patient?: { fullName?: string; uhid?: string } }) => ({ id: a.id, label: a.patient?.fullName ? `${a.patient.fullName} (${a.patient.uhid ?? ""})` : a.id })) : null,
    };
  }, [canSurveillance]);

  const reload = useCallback(async () => {
    const data = await fetchAll();
    if (data.icu) setIcu(data.icu);
    if (data.immuns) setImmuns(data.immuns);
    if (data.cases) setCases(data.cases);
    if (data.patients) setPatients(data.patients);
    if (data.admissions) setAdmissions(data.admissions);
  }, [fetchAll]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        if (data.icu) setIcu(data.icu);
        if (data.immuns) setImmuns(data.immuns);
        if (data.cases) setCases(data.cases);
        if (data.patients) setPatients(data.patients);
        if (data.admissions) setAdmissions(data.admissions);
      })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Failed to load clinical extensions"); });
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
        <h1 className="text-2xl font-bold text-slate-900">ICU Flowsheets, Immunizations &amp; IDSP Surveillance</h1>
        <p className="text-sm text-slate-600">Append-only critical-care flowsheets, immunization lots, and local-only notifiable disease drafts (zero live NCDC/IDSP calls).</p>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">ICU Flowsheets (Append-Only)</h2>
        {canIcuWrite && (
          <form className="mt-3 grid gap-2 sm:grid-cols-6" onSubmit={(e) => { e.preventDefault(); void postJson("/api/clinical/icu-flowsheets", { admissionId: admId, spo2Pct: Number(spo2), heartRateBpm: Number(hr), gcsScore: Number(gcs), ...(vent ? { ventilatorMode: vent } : {}) }, "ICU entry recorded."); }}>
            <select required value={admId} onChange={(e) => setAdmId(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm"><option value="">Active Admission…</option>{admissions.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
            <input required type="number" min="0" max="100" value={spo2} onChange={(e) => setSpo2(e.target.value)} placeholder="SpO2 %" className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <input required type="number" min="20" max="260" value={hr} onChange={(e) => setHr(e.target.value)} placeholder="HR bpm" className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <input required type="number" min="3" max="15" value={gcs} onChange={(e) => setGcs(e.target.value)} placeholder="GCS 3-15" className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <input value={vent} onChange={(e) => setVent(e.target.value)} placeholder="Vent mode (opt)" className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <button type="submit" className="rounded bg-teal-700 px-3 py-1.5 text-sm font-medium text-white">Append</button>
          </form>
        )}
        <div className="mt-3 overflow-x-auto">
        <table className="min-w-full text-left text-xs">
          <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">Patient</th><th>SpO2</th><th>HR</th><th>GCS</th><th>Alert</th><th>Recorded</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{icu.map((r) => <tr key={r.id}><td className="py-2">{r.patient.fullName} ({r.patient.uhid})</td><td>{r.spo2Pct ?? "—"}%</td><td>{r.heartRateBpm ?? "—"}</td><td>{r.gcsScore ?? "—"}</td><td className="font-bold">{r.alertLevel}</td><td>{formatDateTime(r.recordedAt)}</td></tr>)}</tbody>
        </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">Immunization Records (Append-Only)</h2>
        {canIcuWrite && (
          <form className="mt-3 grid gap-2 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void postJson("/api/clinical/immunizations", { patientId: immPatId, vaccineName: vaccine, lotNumber: lot }, "Immunization recorded."); }}>
            <select required value={immPatId} onChange={(e) => setImmPatId(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm"><option value="">Patient…</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
            <input required value={vaccine} onChange={(e) => setVaccine(e.target.value)} placeholder="Vaccine name" className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <input required value={lot} onChange={(e) => setLot(e.target.value)} placeholder="Lot / batch #" className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <button type="submit" className="rounded bg-teal-700 px-3 py-1.5 text-sm font-medium text-white">Record Dose</button>
          </form>
        )}
        <div className="mt-3 overflow-x-auto">
        <table className="min-w-full text-left text-xs">
          <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">Patient</th><th>Vaccine</th><th>Dose</th><th>Lot</th><th>Date</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{immuns.map((r) => <tr key={r.id}><td className="py-2">{r.patient.fullName} ({r.patient.uhid})</td><td>{r.vaccineName}</td><td>#{r.doseNumber}</td><td className="font-mono">{r.lotNumber}</td><td>{formatDateTime(r.administeredAt)}</td></tr>)}</tbody>
        </table>
        </div>
      </section>

      {canSurveillance && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold">Notifiable Disease Surveillance Drafts (IDSP/NCDC — Local Only)</h2>
          <form className="mt-3 grid gap-2 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void postJson("/api/clinical/surveillance", { patientId: survPatId, syndromeCode: synCode, diseaseLabel: disLabel, onsetDate: new Date().toISOString() }, "Surveillance draft saved (no external govt API call made)."); }}>
            <select required value={survPatId} onChange={(e) => setSurvPatId(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm"><option value="">Patient…</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
            <input required value={synCode} onChange={(e) => setSynCode(e.target.value)} placeholder="Code (e.g. A90)" className="rounded border border-slate-300 px-2 py-1.5 text-sm font-mono" />
            <input required value={disLabel} onChange={(e) => setDisLabel(e.target.value)} placeholder="Disease label" className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <button type="submit" className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white">Save Draft</button>
          </form>
          <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">Patient</th><th>Code</th><th>Label</th><th>Status</th><th>Onset</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{cases.map((r) => <tr key={r.id}><td className="py-2">{r.patient.fullName} ({r.patient.uhid})</td><td className="font-mono">{r.syndromeCode}</td><td>{r.diseaseLabel}</td><td>{r.status}</td><td>{r.onsetDate.slice(0, 10)}</td></tr>)}</tbody>
          </table>
          </div>
        </section>
      )}
    </div>
  );
}
