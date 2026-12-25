"use client";

import { useCallback, useEffect, useState } from "react";
import { Ambulance, Droplets, Scissors } from "lucide-react";
import { EmergencyTransferPanel } from "./EmergencyTransferPanel";

interface OtRow { id: string; otRoom: string; procedureName: string; scheduledStart: string; scheduledEnd: string; status: string; whoChecklistPassed: boolean; patient: { uhid: string; fullName: string }; surgeon: { name: string }; }
interface BloodRow { id: string; bagNumber: string; bloodGroup: string; component: string; expiryDate: string; status: string; }
interface AmbUnit { id: string; vehicleNumber: string; driverName: string; status: string; }
interface AmbDisp { id: string; dispatchNumber: string; destination: string; reason: string; status: string; ambulance: { vehicleNumber: string }; }
interface Opt { id: string; label: string; }

const BLOOD_GROUPS = ["A_POS", "A_NEG", "B_POS", "B_NEG", "AB_POS", "AB_NEG", "O_POS", "O_NEG"] as const;

export function HospitalOpsWorkspace({ canManage }: { canManage: boolean }) {
  const [otRows, setOtRows] = useState<OtRow[]>([]);
  const [bloodRows, setBloodRows] = useState<BloodRow[]>([]);
  const [ambUnits, setAmbUnits] = useState<AmbUnit[]>([]);
  const [ambDispatches, setAmbDispatches] = useState<AmbDisp[]>([]);
  const [patients, setPatients] = useState<Opt[]>([]);
  const [doctors, setDoctors] = useState<Opt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [otRoom, setOtRoom] = useState("OT-1");
  const [otPat, setOtPat] = useState("");
  const [otDoc, setOtDoc] = useState("");
  const [otProc, setOtProc] = useState("");
  const [otStart, setOtStart] = useState("2027-01-15T09:00");
  const [otEnd, setOtEnd] = useState("2027-01-15T11:00");

  const [bagNo, setBagNo] = useState("");
  const [bg, setBg] = useState("O_NEG");
  const [comp, setComp] = useState("PRBC");
  const [exp, setExp] = useState("2027-06-30");
  const [issuePat, setIssuePat] = useState("");
  const [issueBg, setIssueBg] = useState("O_POS");

  const [vehNo, setVehNo] = useState("");
  const [driver, setDriver] = useState("");
  const [phone, setPhone] = useState("");
  const [dispAmbId, setDispAmbId] = useState("");
  const [dispDest, setDispDest] = useState("");
  const [dispReason, setDispReason] = useState("");

  const fetchAll = useCallback(async () => {
    const [oRes, bRes, aRes, pRes, dRes] = await Promise.all([
      fetch("/api/ops/ot", { cache: "no-store" }),
      fetch("/api/ops/blood-bank", { cache: "no-store" }),
      fetch("/api/ops/ambulances", { cache: "no-store" }),
      fetch("/api/patients?limit=50", { cache: "no-store" }),
      fetch("/api/doctors", { cache: "no-store" }),
    ]);
    const [oj, bj, aj, pj, dj] = await Promise.all([oRes.json(), bRes.json(), aRes.json(), pRes.json(), dRes.json()]);
    return {
      otRows: oRes.ok ? (oj.data ?? []) : null,
      bloodRows: bRes.ok ? (bj.data ?? []) : null,
      ambUnits: aRes.ok ? (aj.data?.units ?? []) : null,
      ambDispatches: aRes.ok ? (aj.data?.dispatches ?? []) : null,
      patients: pRes.ok ? (pj.data?.patients ?? []).map((p: { id: string; uhid: string; fullName: string }) => ({ id: p.id, label: `${p.fullName} (${p.uhid})` })) : null,
      doctors: dRes.ok ? (dj.data?.doctors ?? dj.data ?? []).map((d: { id: string; name: string }) => ({ id: d.id, label: d.name })) : null,
    };
  }, []);

  const loadAll = useCallback(async () => {
    const data = await fetchAll();
    if (data.otRows) setOtRows(data.otRows);
    if (data.bloodRows) setBloodRows(data.bloodRows);
    if (data.ambUnits) setAmbUnits(data.ambUnits);
    if (data.ambDispatches) setAmbDispatches(data.ambDispatches);
    if (data.patients) setPatients(data.patients);
    if (data.doctors) setDoctors(data.doctors);
  }, [fetchAll]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        if (data.otRows) setOtRows(data.otRows);
        if (data.bloodRows) setBloodRows(data.bloodRows);
        if (data.ambUnits) setAmbUnits(data.ambUnits);
        if (data.ambDispatches) setAmbDispatches(data.ambDispatches);
        if (data.patients) setPatients(data.patients);
        if (data.doctors) setDoctors(data.doctors);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Failed to load operations data");
      });
    return () => {
      active = false;
    };
  }, [fetchAll]);

  async function postJson(url: string, body: Record<string, unknown>, msg: string) {
    setError(null); setNotice(null);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json();
    if (!res.ok) { setError(json?.error?.message ?? "Request failed"); return; }
    setNotice(msg);
    await loadAll();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">OT, Blood Bank &amp; Ambulance Dispatch</h1>
        <p className="text-sm text-slate-600">Conflict-checked OT scheduling, ABO/Rh compatibility + expiry-gated blood issue, and ambulance dispatch tracking.</p>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-base font-semibold"><Scissors className="h-4 w-4 text-teal-700" aria-hidden="true" />Operating Theatre Bookings</h2>
        {canManage && (
          <form className="mt-3 grid gap-2 sm:grid-cols-6" onSubmit={(e) => { e.preventDefault(); void postJson("/api/ops/ot", { otRoom, patientId: otPat, surgeonId: otDoc, procedureName: otProc, scheduledStart: new Date(otStart).toISOString(), scheduledEnd: new Date(otEnd).toISOString(), whoChecklistPassed: true }, "OT slot booked."); }}>
            <input required value={otRoom} onChange={(e) => setOtRoom(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <select required value={otPat} onChange={(e) => setOtPat(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm"><option value="">Patient…</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
            <select required value={otDoc} onChange={(e) => setOtDoc(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm"><option value="">Surgeon…</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</select>
            <input required placeholder="Procedure" value={otProc} onChange={(e) => setOtProc(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <input required type="datetime-local" value={otStart} onChange={(e) => setOtStart(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-xs" />
            <input required type="datetime-local" value={otEnd} onChange={(e) => setOtEnd(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-xs" />
            <button type="submit" className="rounded-lg bg-teal-700 px-3 py-1.5 text-sm text-white sm:col-span-6">Book OT Room</button>
          </form>
        )}
        <ul className="mt-3 divide-y divide-slate-100 text-xs">{otRows.map((o) => <li key={o.id} className="py-2"><strong>{o.otRoom}</strong> · {o.procedureName} — {o.patient.uhid} ({o.surgeon.name}) · {o.scheduledStart.slice(0, 16)} → {o.scheduledEnd.slice(11, 16)} [{o.status}]</li>)}</ul>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-base font-semibold"><Droplets className="h-4 w-4 text-red-700" aria-hidden="true" />Blood Bank Inventory (ABO/Rh Guard)</h2>
        {canManage && (
          <div className="mt-3 grid gap-2 sm:grid-cols-5">
            <input placeholder="Bag #" value={bagNo} onChange={(e) => setBagNo(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <select value={bg} onChange={(e) => setBg(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm">{BLOOD_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}</select>
            <select value={comp} onChange={(e) => setComp(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm">{["WHOLE", "PRBC", "FFP", "PLATELETS"].map((c) => <option key={c} value={c}>{c}</option>)}</select>
            <input type="date" value={exp} onChange={(e) => setExp(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <button onClick={() => void postJson("/api/ops/blood-bank", { bagNumber: bagNo, bloodGroup: bg, component: comp, expiryDate: new Date(`${exp}T23:59:59Z`).toISOString() }, "Blood unit added.")} className="rounded-lg bg-red-700 px-3 py-1.5 text-sm text-white">Add Unit</button>
            <select value={issuePat} onChange={(e) => setIssuePat(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm sm:col-span-2"><option value="">Recipient patient (to issue)…</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
            <select value={issueBg} onChange={(e) => setIssueBg(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm">{BLOOD_GROUPS.map((g) => <option key={g} value={g}>Recipient: {g}</option>)}</select>
          </div>
        )}
        <div className="mt-3 overflow-x-auto">
        <table className="min-w-full text-left text-xs">
          <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">Bag #</th><th>Group</th><th>Component</th><th>Expiry</th><th>Status</th><th>Action</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {bloodRows.map((u) => (
              <tr key={u.id}>
                <td className="py-2 font-mono">{u.bagNumber}</td>
                <td className="font-semibold">{u.bloodGroup}</td>
                <td>{u.component}</td>
                <td>{u.expiryDate.slice(0, 10)}</td>
                <td>{u.status}</td>
                <td>{canManage && u.status === "AVAILABLE" && issuePat && <button onClick={() => void postJson(`/api/ops/blood-bank/${u.id}/issue`, { patientId: issuePat, recipientBloodGroup: issueBg }, "Blood unit issued safely.")} className="rounded bg-red-700 px-2 py-1 text-xs text-white">Issue</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-base font-semibold"><Ambulance className="h-4 w-4 text-teal-700" aria-hidden="true" />Ambulance Fleet &amp; Dispatch</h2>
        {canManage && (
          <div className="mt-3 grid gap-2 sm:grid-cols-4">
            <input placeholder="Vehicle # (DL01AB1234)" value={vehNo} onChange={(e) => setVehNo(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <input placeholder="Driver Name" value={driver} onChange={(e) => setDriver(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <input placeholder="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <button onClick={() => void postJson("/api/ops/ambulances", { vehicleNumber: vehNo, driverName: driver, contactPhone: phone }, "Ambulance registered.")} className="rounded-lg bg-teal-700 px-3 py-1.5 text-sm text-white">Add Ambulance</button>
            <select value={dispAmbId} onChange={(e) => setDispAmbId(e.target.value)} className="w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm"><option value="">Available vehicle…</option>{ambUnits.filter((a) => a.status === "AVAILABLE").map((a) => <option key={a.id} value={a.id}>{a.vehicleNumber} ({a.driverName})</option>)}</select>
            <input placeholder="Destination" value={dispDest} onChange={(e) => setDispDest(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <input placeholder="Emergency / transfer reason" value={dispReason} onChange={(e) => setDispReason(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
            <button onClick={() => void postJson("/api/ops/ambulances/dispatch", { ambulanceId: dispAmbId, destination: dispDest, reason: dispReason }, "Ambulance dispatched.")} className="rounded-lg bg-amber-700 px-3 py-1.5 text-sm text-white">Dispatch</button>
          </div>
        )}
        <ul className="mt-3 space-y-1 text-xs">{ambDispatches.map((d) => <li key={d.id}><strong>{d.dispatchNumber}</strong> · {d.ambulance.vehicleNumber} → {d.destination} ({d.reason}) [{d.status}]</li>)}</ul>
      </section>

      <EmergencyTransferPanel patients={patients} />
    </div>
  );
}
