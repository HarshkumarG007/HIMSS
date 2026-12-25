"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { useDashboardUser } from "./DashboardAuthProvider";
import { formatDateOnly } from "@/lib/format";
import { StatusBadge } from "./StatusBadge";

interface FollowUpRow {
  id: string;
  category: string;
  title: string;
  dueDate: string;
  status: string;
  lastChannel: string | null;
  patient: { id: string; uhid: string; fullName: string };
}

interface ConsentRow {
  id: string;
  patientId: string;
  artefactRef: string;
  purposeCode: string;
  mentalHealthExcluded: boolean;
  status: string;
  validFrom: string;
  validUntil: string;
}

export function FollowUpsWorkspace() {
  const { role } = useDashboardUser();
  const canFollowUps = ["ADMIN", "RECEPTION", "DOCTOR", "NURSE"].includes(role);
  const canConsents = ["ADMIN", "DOCTOR", "PRIVACY_OFFICER"].includes(role);

  const [followUps, setFollowUps] = useState<FollowUpRow[]>([]);
  const [consents, setConsents] = useState<ConsentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [fuPatientId, setFuPatientId] = useState("");
  const [fuTitle, setFuTitle] = useState("");
  const [fuCategory, setFuCategory] = useState("OPD_REVIEW");
  const [fuDue, setFuDue] = useState("2027-01-15");

  const [cPatientId, setCPatientId] = useState("");
  const [cRef, setCRef] = useState("");
  const [cPurpose, setCPurpose] = useState("CAREMGT");

  const loadAll = useCallback(() => {
    if (canFollowUps) {
      apiFetch<{ items: FollowUpRow[] }>("/api/follow-ups")
        .then((res) => setFollowUps(res.items))
        .catch(() => {});
    }
    if (canConsents) {
      apiFetch<{ records: ConsentRow[] }>("/api/interoperability/abdm-consents")
        .then((res) => setConsents(res.records))
        .catch(() => {});
    }
  }, [canFollowUps, canConsents]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleCreateFollowUp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch("/api/follow-ups", {
        method: "POST",
        body: JSON.stringify({
          patientId: fuPatientId.trim(),
          category: fuCategory,
          title: fuTitle.trim(),
          dueDate: `${fuDue}T09:00:00.000Z`,
        }),
      });
      setFuTitle("");
      setNotice("Follow-up reminder scheduled.");
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create follow-up.");
    }
  }

  async function handleRemindDemo(id: string) {
    setError(null);
    try {
      await apiFetch(`/api/follow-ups/${id}/transition`, {
        method: "POST",
        body: JSON.stringify({ status: "REMINDED_DEMO_NOOP", channel: "SMS_DEMO" }),
      });
      setNotice("Logged REMINDED_DEMO_NOOP — external SMS/WhatsApp disabled on ₹0 prototype.");
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update follow-up.");
    }
  }

  async function handleCreateConsent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch("/api/interoperability/abdm-consents", {
        method: "POST",
        body: JSON.stringify({
          patientId: cPatientId.trim(),
          artefactRef: cRef.trim(),
          purposeCode: cPurpose,
          hiTypes: ["OPConsultation", "Prescription", "DiagnosticReport"],
          mentalHealthExcluded: true,
          validFrom: "2026-12-25T00:00:00.000Z",
          validUntil: "2027-06-25T00:00:00.000Z",
        }),
      });
      setCRef("");
      setNotice("Local ABDM consent record saved (mentalHealthExcluded=true; zero live NHA calls).");
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record local consent.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Follow-Ups &amp; Local ABDM Consent Ledger</h1>
        <p className="mt-1 text-sm text-slate-600">
          Recall scheduling (SMS/WhatsApp strictly DEMO_NOOP) and local DPDP/ABDM consent metadata with
          DB-enforced mental-health exclusion. Zero live external calls.
        </p>
      </div>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

      {canFollowUps && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <BellRing className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Follow-Up &amp; Recall Queue ({followUps.length})
          </h2>
          <form onSubmit={handleCreateFollowUp} className="mt-3 grid gap-2 sm:grid-cols-5">
            <input required value={fuPatientId} onChange={(e) => setFuPatientId(e.target.value)} placeholder="Patient ID" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <select value={fuCategory} onChange={(e) => setFuCategory(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="OPD_REVIEW">OPD Review</option>
              <option value="VACCINE_DUE">Vaccine Due</option>
              <option value="CHRONIC_CARE">Chronic Care</option>
              <option value="LAB_REPEAT">Lab Repeat</option>
              <option value="POST_DISCHARGE">Post Discharge</option>
            </select>
            <input required value={fuTitle} onChange={(e) => setFuTitle(e.target.value)} placeholder="Reason / Title" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input required type="date" value={fuDue} onChange={(e) => setFuDue(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <button type="submit" className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800">Schedule</button>
          </form>
          <div className="mt-4 space-y-2 text-xs">
            {followUps.map((f) => (
              <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3">
                <div>
                  <p className="font-semibold text-slate-900">{f.title} — {f.patient.fullName} ({f.patient.uhid})</p>
                  <p className="text-slate-600">{f.category} · Due {formatDateOnly(f.dueDate)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={f.status} />
                  {f.status === "DUE" && (
                    <button
                      type="button"
                      onClick={() => handleRemindDemo(f.id)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Mark Reminded (DEMO)
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {canConsents && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Local ABDM / DPDP Consent Artefact Ledger ({consents.length})
          </h2>
          <form onSubmit={handleCreateConsent} className="mt-3 grid gap-2 sm:grid-cols-4">
            <input required value={cPatientId} onChange={(e) => setCPatientId(e.target.value)} placeholder="Patient ID" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input required value={cRef} onChange={(e) => setCRef(e.target.value)} placeholder="Artefact Ref (e.g. CA-DEMO-01)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <select value={cPurpose} onChange={(e) => setCPurpose(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="CAREMGT">CAREMGT</option>
              <option value="BTG">BTG</option>
              <option value="PUBHLTH">PUBHLTH</option>
              <option value="HPAYMT">HPAYMT</option>
              <option value="DSRCH">DSRCH</option>
            </select>
            <button type="submit" className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900">Record Consent</button>
          </form>
          <div className="mt-4 space-y-2 text-xs">
            {consents.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3">
                <div>
                  <p className="font-mono font-semibold text-slate-900">{c.artefactRef} · {c.purposeCode}</p>
                  <p className="text-slate-600">MH Excluded: {String(c.mentalHealthExcluded)} · Valid {formatDateOnly(c.validFrom)} → {formatDateOnly(c.validUntil)}</p>
                </div>
                <StatusBadge status={c.status} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
