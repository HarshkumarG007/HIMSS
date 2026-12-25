"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Globe2, HeartPulse, Share2, ShieldAlert } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { useDashboardUser } from "./DashboardAuthProvider";
import { StatusBadge } from "./StatusBadge";

interface RuralRow {
  id: string;
  referralNumber: string;
  sourceClinicName: string;
  chwName: string | null;
  specialtyNeeded: string;
  urgency: string;
  status: string;
  version: number;
  clinicalSummary: string;
  patient: { id: string; uhid: string; fullName: string };
}

interface IncidentRow {
  id: string;
  incidentNumber: string;
  category: string;
  severity: string;
  summary: string;
  immediateAction: string;
  createdAt: string;
  reportedBy: { name: string; role: string };
}

interface ShareRow {
  id: string;
  grantRef: string;
  recipientLabel: string;
  recipientKind: string;
  mentalHealthExcluded: boolean;
  expiresAt: string;
  status: string;
  patient: { id: string; uhid: string; fullName: string };
}

interface DonorRow {
  id: string;
  donorCode: string;
  displayAlias: string;
  bloodGroup: string;
  eligibleAfterDate: string;
  active: boolean;
}

interface OrganRow {
  id: string;
  referralCode: string;
  authorizedBody: string;
  organCategory: string;
  externalRefCode: string;
  status: string;
}

type TabKey = "rural" | "incidents" | "sharing" | "donors";

export function EcosystemWorkspace() {
  const { role } = useDashboardUser();
  const canRural = ["ADMIN", "RECEPTION", "DOCTOR", "NURSE"].includes(role);
  const canIncidentRead = ["ADMIN", "DOCTOR", "NURSE"].includes(role);
  const canIncidentReport = ["ADMIN", "RECEPTION", "DOCTOR", "NURSE", "PHARMACIST", "LAB_TECH"].includes(role);
  const canShare = ["ADMIN", "RECEPTION", "DOCTOR"].includes(role);
  const canRegistry = ["ADMIN", "DOCTOR", "NURSE"].includes(role);

  const [tab, setTab] = useState<TabKey>(canRural ? "rural" : "incidents");
  const [rural, setRural] = useState<RuralRow[]>([]);
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [donors, setDonors] = useState<DonorRow[]>([]);
  const [organs, setOrgans] = useState<OrganRow[]>([]);
  const [oneTimeToken, setOneTimeToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [rPat, setRPat] = useState("");
  const [rClinic, setRClinic] = useState("");
  const [rSpec, setRSpec] = useState("General Medicine");
  const [rSum, setRSum] = useState("");

  const [iCat, setICat] = useState("MEDICATION_NEAR_MISS");
  const [iSev, setISev] = useState("NEAR_MISS");
  const [iSum, setISum] = useState("");
  const [iAct, setIAct] = useState("");

  const [sPat, setSPat] = useState("");
  const [sLabel, setSLabel] = useState("");
  const [sKind, setSKind] = useState("CAREGIVER");

  const [dAlias, setDAlias] = useState("");
  const [dGroup, setDGroup] = useState("O_POS");
  const [dPhone, setDPhone] = useState("");

  const [oBody, setOBody] = useState("NOTTO");
  const [oCat, setOCat] = useState("Kidney");
  const [oRef, setORef] = useState("");

  const loadAll = useCallback(() => {
    if (canRural) apiFetch<{ referrals: RuralRow[] }>("/api/rural/referrals").then((r) => setRural(r.referrals)).catch(() => {});
    if (canIncidentRead) apiFetch<{ incidents: IncidentRow[] }>("/api/clinical-safety/incidents").then((r) => setIncidents(r.incidents)).catch(() => {});
    if (canShare) apiFetch<{ grants: ShareRow[] }>("/api/health-records/share").then((r) => setShares(r.grants)).catch(() => {});
    if (canRegistry) {
      apiFetch<{ donors: DonorRow[] }>("/api/ops/blood-donors").then((r) => setDonors(r.donors)).catch(() => {});
      apiFetch<{ referrals: OrganRow[] }>("/api/ops/organ-referrals").then((r) => setOrgans(r.referrals)).catch(() => {});
    }
  }, [canRural, canIncidentRead, canShare, canRegistry]);

  useEffect(() => { loadAll(); }, [loadAll]);

  async function submitRural(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    try {
      await apiFetch("/api/rural/referrals", {
        method: "POST",
        body: JSON.stringify({
          patientId: rPat.trim(),
          idempotencyKey: `rur-${rPat.trim()}-${Date.now().toString(36)}`,
          sourceClinicName: rClinic.trim(),
          specialtyNeeded: rSpec.trim(),
          urgency: "ROUTINE",
          clinicalSummary: rSum.trim(),
        }),
      });
      setRSum(""); setNotice("Rural/CHW referral logged."); loadAll();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to log referral."); }
  }

  async function submitIncident(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    try {
      await apiFetch("/api/clinical-safety/incidents", {
        method: "POST",
        body: JSON.stringify({ category: iCat, severity: iSev, summary: iSum.trim(), immediateAction: iAct.trim() }),
      });
      setISum(""); setIAct(""); setNotice("Append-only safety incident logged."); loadAll();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to report incident."); }
  }

  async function submitShare(e: React.FormEvent) {
    e.preventDefault(); setError(null); setOneTimeToken(null);
    try {
      const res = await apiFetch<{ oneTimeShareToken: string }>("/api/health-records/share", {
        method: "POST",
        body: JSON.stringify({
          patientId: sPat.trim(),
          recipientLabel: sLabel.trim(),
          recipientKind: sKind,
          allowedScopes: ["DEMOGRAPHICS", "APPOINTMENTS", "VITALS", "LAB_REPORTS"],
          mentalHealthExcluded: true,
          expiresInHours: 168,
        }),
      });
      setOneTimeToken(res.oneTimeShareToken);
      setSLabel(""); setNotice("Record share grant created (MH notes excluded; token shown once)."); loadAll();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to create share grant."); }
  }

  async function revokeShare(id: string) {
    setError(null);
    try {
      await apiFetch(`/api/health-records/share/${id}`, {
        method: "DELETE",
        body: JSON.stringify({ reason: "Revoked via Ecosystem workspace" }),
      });
      setNotice("Share grant revoked permanently."); loadAll();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to revoke share grant."); }
  }

  async function submitDonor(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    try {
      await apiFetch("/api/ops/blood-donors", {
        method: "POST",
        body: JSON.stringify({
          displayAlias: dAlias.trim(),
          bloodGroup: dGroup,
          phone: dPhone.trim(),
          consentObtained: true,
          eligibleAfterDate: new Date().toISOString(),
        }),
      });
      setDAlias(""); setDPhone(""); setNotice("Voluntary donor registered (HMAC contact hash only — zero plaintext phone stored)."); loadAll();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to register donor."); }
  }

  async function submitOrgan(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    try {
      await apiFetch("/api/ops/organ-referrals", {
        method: "POST",
        body: JSON.stringify({
          idempotencyKey: `org-${oRef.trim()}-${Date.now().toString(36)}`,
          authorizedBody: oBody,
          organCategory: oCat.trim(),
          externalRefCode: oRef.trim(),
        }),
      });
      setORef(""); setNotice("Authorized-body organ referral logged (THOTA 1994 logistics only — zero autonomous allocation)."); loadAll();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed to log organ referral."); }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <Globe2 className="h-6 w-6 text-teal-700" aria-hidden="true" />
          Connected Care, Safety Incidents &amp; Coordination Registry
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Rural/CHW referrals, append-only safety incident reports, MH-excluded caregiver record sharing,
          HMAC-hashed blood donor registry, and THOTA/NOTTO referral logs.
        </p>
      </div>

      {error && <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /><span>{error}</span></div>}
      {notice && <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /><span>{notice}</span></div>}
      {oneTimeToken && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <strong>One-Time Share Token (stored hashed only — copy now):</strong>{" "}
          <span className="font-mono break-all">{oneTimeToken}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {canRural && <button type="button" onClick={() => setTab("rural")} className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "rural" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>Rural / CHW Referrals ({rural.length})</button>}
        {canIncidentReport && <button type="button" onClick={() => setTab("incidents")} className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "incidents" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>Safety Incidents ({incidents.length})</button>}
        {canShare && <button type="button" onClick={() => setTab("sharing")} className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "sharing" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>Record Sharing ({shares.length})</button>}
        {canRegistry && <button type="button" onClick={() => setTab("donors")} className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "donors" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>Blood Donors &amp; THOTA ({donors.length}/{organs.length})</button>}
      </div>

      {tab === "rural" && canRural && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
          <form onSubmit={submitRural} className="grid gap-2 sm:grid-cols-4">
            <input required value={rPat} onChange={(e) => setRPat(e.target.value)} placeholder="Patient ID" className="rounded border border-slate-300 px-3 py-2 text-sm" />
            <input required value={rClinic} onChange={(e) => setRClinic(e.target.value)} placeholder="PHC / Rural Clinic Name" className="rounded border border-slate-300 px-3 py-2 text-sm" />
            <input required value={rSpec} onChange={(e) => setRSpec(e.target.value)} placeholder="Specialty needed" className="rounded border border-slate-300 px-3 py-2 text-sm" />
            <input required value={rSum} onChange={(e) => setRSum(e.target.value)} placeholder="Summary (no MH notes)" className="rounded border border-slate-300 px-3 py-2 text-sm" />
            <button type="submit" className="rounded bg-teal-700 px-4 py-2 text-sm font-medium text-white sm:col-span-4">Log Rural / CHW Referral</button>
          </form>
          {rural.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-3">
              <div><p className="font-semibold text-slate-900">{r.referralNumber} · {r.sourceClinicName} → {r.specialtyNeeded} ({r.patient.uhid})</p><p className="text-slate-600">{r.clinicalSummary}</p></div>
              <StatusBadge status={r.status} />
            </div>
          ))}
        </section>
      )}

      {tab === "incidents" && canIncidentReport && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
          <p className="flex items-center gap-1.5 text-amber-900"><ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />Append-only non-punitive safety log (cannot be updated or deleted).</p>
          <form onSubmit={submitIncident} className="grid gap-2 sm:grid-cols-2">
            <select value={iCat} onChange={(e) => setICat(e.target.value)} className="rounded border border-slate-300 px-3 py-2 text-sm">
              {["MEDICATION_NEAR_MISS", "ALLERGY_MISS", "FALL", "HANDOFF_GAP", "LAB_DELAY", "EQUIPMENT", "PRIVACY", "OTHER"].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={iSev} onChange={(e) => setISev(e.target.value)} className="rounded border border-slate-300 px-3 py-2 text-sm">
              {["NEAR_MISS", "LOW", "MODERATE", "SEVERE"].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <input required minLength={5} value={iSum} onChange={(e) => setISum(e.target.value)} placeholder="Objective incident summary" className="rounded border border-slate-300 px-3 py-2 text-sm" />
            <input required minLength={5} value={iAct} onChange={(e) => setIAct(e.target.value)} placeholder="Immediate corrective action taken" className="rounded border border-slate-300 px-3 py-2 text-sm" />
            <button type="submit" className="rounded bg-amber-700 px-4 py-2 text-sm font-medium text-white sm:col-span-2">Submit Append-Only Incident</button>
          </form>
          {canIncidentRead && incidents.map((inc) => (
            <div key={inc.id} className="rounded border border-slate-200 p-3">
              <div className="flex items-center justify-between gap-2"><span className="font-semibold text-slate-900">{inc.incidentNumber} · {inc.category}</span><StatusBadge status={inc.severity} /></div>
              <p className="mt-1 text-slate-700">{inc.summary}</p>
              <p className="text-slate-500">Immediate action: {inc.immediateAction} · Reported by {inc.reportedBy.name}</p>
            </div>
          ))}
        </section>
      )}

      {tab === "sharing" && canShare && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
          <form onSubmit={submitShare} className="grid gap-2 sm:grid-cols-4">
            <input required value={sPat} onChange={(e) => setSPat(e.target.value)} placeholder="Patient ID" className="rounded border border-slate-300 px-3 py-2 text-sm" />
            <input required value={sLabel} onChange={(e) => setSLabel(e.target.value)} placeholder="Recipient label" className="rounded border border-slate-300 px-3 py-2 text-sm" />
            <select value={sKind} onChange={(e) => setSKind(e.target.value)} className="rounded border border-slate-300 px-3 py-2 text-sm">
              <option value="CAREGIVER">Caregiver</option>
              <option value="EXTERNAL_DOCTOR">External Doctor</option>
              <option value="REFERRING_CLINIC">Referring Clinic</option>
            </select>
            <button type="submit" className="inline-flex items-center justify-center gap-1 rounded bg-teal-700 px-4 py-2 text-sm font-medium text-white"><Share2 className="h-4 w-4" aria-hidden="true" />Create Grant</button>
          </form>
          {shares.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-3">
              <div><p className="font-semibold text-slate-900">{s.grantRef} · {s.recipientLabel} ({s.recipientKind}) — {s.patient.uhid}</p><p className="text-slate-500">MH Excluded: {String(s.mentalHealthExcluded)} · Expires: {s.expiresAt.slice(0, 10)}</p></div>
              <div className="flex items-center gap-2"><StatusBadge status={s.status} />{s.status === "ACTIVE" && <button type="button" onClick={() => void revokeShare(s.id)} className="rounded bg-red-700 px-2.5 py-1 text-white">Revoke</button>}</div>
            </div>
          ))}
        </section>
      )}

      {tab === "donors" && canRegistry && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
            <h2 className="flex items-center gap-1.5 text-base font-semibold"><HeartPulse className="h-4 w-4 text-red-700" aria-hidden="true" />Voluntary Blood Donors (HMAC-Only)</h2>
            <form onSubmit={submitDonor} className="grid gap-2">
              <input required value={dAlias} onChange={(e) => setDAlias(e.target.value)} placeholder="Display alias (no full PII)" className="rounded border border-slate-300 px-3 py-1.5 text-sm" />
              <div className="flex gap-2">
                <select value={dGroup} onChange={(e) => setDGroup(e.target.value)} className="rounded border border-slate-300 px-3 py-1.5 text-sm">{["A_POS", "A_NEG", "B_POS", "B_NEG", "AB_POS", "AB_NEG", "O_POS", "O_NEG"].map((g) => <option key={g} value={g}>{g}</option>)}</select>
                <input required value={dPhone} onChange={(e) => setDPhone(e.target.value)} placeholder="10-digit phone (hashed only)" className="flex-1 rounded border border-slate-300 px-3 py-1.5 text-sm" />
              </div>
              <button type="submit" className="rounded bg-red-700 px-3 py-1.5 text-sm font-medium text-white">Register Voluntary Donor</button>
            </form>
            {donors.map((d) => <div key={d.id} className="rounded border border-slate-200 p-2">{d.donorCode} · {d.displayAlias} · <strong>{d.bloodGroup}</strong></div>)}
          </section>

          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
            <h2 className="text-base font-semibold">THOTA 1994 / NOTTO Organ Referral Log</h2>
            <p className="text-slate-600">Authorized-body logistics only — zero autonomous matching or allocation.</p>
            <form onSubmit={submitOrgan} className="grid gap-2">
              <div className="flex gap-2">
                <select value={oBody} onChange={(e) => setOBody(e.target.value)} className="rounded border border-slate-300 px-3 py-1.5 text-sm"><option value="NOTTO">NOTTO</option><option value="ROTTO">ROTTO</option><option value="SOTTO">SOTTO</option></select>
                <input required value={oCat} onChange={(e) => setOCat(e.target.value)} placeholder="Organ category" className="flex-1 rounded border border-slate-300 px-3 py-1.5 text-sm" />
              </div>
              <input required value={oRef} onChange={(e) => setORef(e.target.value)} placeholder="Official external referral ref" className="rounded border border-slate-300 px-3 py-1.5 text-sm" />
              <button type="submit" className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white">Log External Referral</button>
            </form>
            {organs.map((o) => <div key={o.id} className="rounded border border-slate-200 p-2">{o.referralCode} · <strong>{o.authorizedBody}</strong> · {o.organCategory} (Ref: {o.externalRefCode}) [{o.status}]</div>)}
          </section>
        </div>
      )}
    </div>
  );
}
