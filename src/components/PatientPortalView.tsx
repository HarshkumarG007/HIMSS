"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatDateTime, formatInr } from "@/lib/format";

interface PortalData {
  patient: { id: string; uhid: string; fullName: string; ageYears: number; gender: string };
  appointments: Array<{ id: string; scheduledAt: string; status: string; doctor: { name: string; department: string } }>;
  bills: Array<{ id: string; billNumber: string; grandTotalPaise: number; balancePaise: number; paymentStatus: string }>;
  activeMedications: Array<{ id: string; medicationName: string; dosage: string; frequency: string }>;
  labOrders: Array<{ id: string; accessionNumber: string; status: string; test: { name: string; code: string } }>;
  clinicalRedacted: boolean;
  mentalHealthExcluded: boolean;
}

export function PatientPortalView() {
  const [patients, setPatients] = useState<Array<{ id: string; uhid: string; fullName: string }>>([]);
  const [selectedId, setSelectedId] = useState("");
  const [portal, setPortal] = useState<PortalData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/patients?limit=50", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setPatients(j.data?.patients ?? []))
      .catch(() => {});
  }, []);

  async function loadPatient(pid: string) {
    setSelectedId(pid);
    setError(null);
    if (!pid) { setPortal(null); return; }
    const res = await fetch(`/api/portal/preview?patientId=${encodeURIComponent(pid)}`, { cache: "no-store" });
    const json = await res.json();
    if (!res.ok) { setError(json?.error?.message ?? "Could not load portal preview"); return; }
    setPortal(json.data as PortalData);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Patient Portal (Synthetic Self-Service Preview)</h1>
        <p className="text-sm text-slate-600">
          Demonstrates patient-facing longitudinal records — strictly single-patient scoped, zero MentalHealthNote exposure, no SMS cost.
        </p>
      </div>
      <select value={selectedId} onChange={(e) => void loadPatient(e.target.value)} className="w-full max-w-md rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
        <option value="">Select synthetic patient to preview…</option>
        {patients.map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.uhid})</option>)}
      </select>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {portal && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold">{portal.patient.fullName} ({portal.patient.uhid})</h2>
            <p className="text-xs text-slate-500">{portal.patient.ageYears}y · {portal.patient.gender} · Mental-health notes excluded by policy</p>
            <h3 className="mt-4 text-sm font-semibold text-slate-800">Appointments</h3>
            <ul className="mt-2 space-y-1 text-xs">{portal.appointments.map((a) => <li key={a.id}>{formatDateTime(a.scheduledAt)} — {a.doctor.name} ({a.status})</li>)}</ul>
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-800">Active Medications</h3>
            {portal.clinicalRedacted ? <p className="mt-1 text-xs text-slate-500">Hidden for non-clinical role.</p> : (
              <ul className="mt-2 space-y-1 text-xs">{portal.activeMedications.map((m) => <li key={m.id}>{m.medicationName} — {m.dosage} · {m.frequency}</li>)}</ul>
            )}
            <h3 className="mt-4 text-sm font-semibold text-slate-800">Lab Reports</h3>
            <ul className="mt-2 space-y-1 text-xs">{portal.labOrders.map((l) => <li key={l.id}>{l.accessionNumber} — {l.test.name} ({l.status}) <Link href={`/print/lab/${l.id}`} className="text-teal-700 underline">Print</Link></li>)}</ul>
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
            <h3 className="text-sm font-semibold text-slate-800">Bills &amp; Receipts</h3>
            <ul className="mt-2 space-y-1 text-xs">{portal.bills.map((b) => <li key={b.id}>{b.billNumber} — Total {formatInr(b.grandTotalPaise)} · Balance {formatInr(b.balancePaise)} ({b.paymentStatus}) <Link href={`/print/bills/${b.id}`} className="text-teal-700 underline">Print Bill</Link></li>)}</ul>
          </section>
        </div>
      )}
    </div>
  );
}
