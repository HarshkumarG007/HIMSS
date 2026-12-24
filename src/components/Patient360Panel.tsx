"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  FilePlus2,
  GitMerge,
  Pill,
  ShieldAlert,
} from "lucide-react";
import { ClientApiError, apiFetch } from "@/lib/client-api";
import { useDashboardUser } from "./DashboardAuthProvider";
import { StatusBadge } from "./StatusBadge";

interface AllergyRow {
  id: string;
  substance: string;
  reaction: string;
  severity: "MILD" | "MODERATE" | "SEVERE" | "LIFE_THREATENING";
  status: "ACTIVE" | "RESOLVED" | "ENTERED_IN_ERROR";
  resolvedReason: string | null;
  createdAt: string;
  recordedBy: { name: string; role: string };
}

interface VitalAlert {
  level: "CRITICAL" | "WARNING";
  message: string;
}

interface VitalRow {
  id: string;
  systolicMmHg: number | null;
  diastolicMmHg: number | null;
  heartRateBpm: number | null;
  tempCelsiusTenths: number | null;
  spo2Pct: number | null;
  respRatePerMin: number | null;
  weightGrams: number | null;
  criticalFlag: "NORMAL" | "ABNORMAL" | "CRITICAL";
  alerts: VitalAlert[];
  recordedAt: string;
  recordedBy: { name: string; role: string };
}

interface AmendmentRow {
  id: string;
  amendmentText: string;
  reason: string;
  addendumDiagnosis: string | null;
  createdAt: string;
  author: { name: string; role: string };
}

interface Consult360 {
  id: string;
  diagnosis: string;
  icd10Code: string | null;
  signedAt: string | null;
  allergyConflictAcked: boolean;
  allergyConflictReason: string | null;
  createdAt: string;
  doctor: { name: string; department: string };
  amendments: AmendmentRow[];
}

interface MedRow {
  id: string;
  medicineName: string;
  dosage: string;
  frequency: string;
  duration: string;
  consultation: { createdAt: string; doctor: { name: string } };
}

interface Patient360Payload {
  patient: {
    id: string;
    uhid: string;
    ageYears: number;
    mergedIntoPatientId: string | null;
    mergedInto: { id: string; uhid: string; fullName: string } | null;
    mergedFrom: Array<{ id: string; uhid: string; fullName: string }>;
  };
  clinicalRedacted: boolean;
  allergies: AllergyRow[];
  vitals: VitalRow[];
  consultations: Consult360[];
  recentMedications: MedRow[];
  disclaimer: string;
}

export function Patient360Panel({ patientId }: { patientId: string }) {
  const { role } = useDashboardUser();
  const canWriteAllergy = role === "DOCTOR" || role === "ADMIN" || role === "NURSE";
  const canAmend = role === "DOCTOR";
  const isAdmin = role === "ADMIN";

  const [data, setData] = useState<Patient360Payload | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [allergyForm, setAllergyForm] = useState({
    substance: "",
    reaction: "",
    severity: "MODERATE" as AllergyRow["severity"],
  });

  const [vitalForm, setVitalForm] = useState({
    systolicMmHg: "",
    diastolicMmHg: "",
    heartRateBpm: "",
    tempCelsius: "",
    spo2Pct: "",
    respRatePerMin: "",
  });

  const [amendTarget, setAmendTarget] = useState<string | null>(null);
  const [amendForm, setAmendForm] = useState({
    amendmentText: "",
    reason: "",
    addendumDiagnosis: "",
  });

  // ADMIN-only non-destructive unmerge workflow (Phase 17.1 P0.3)
  const [unmergeOpen, setUnmergeOpen] = useState(false);
  const [unmergeReason, setUnmergeReason] = useState("");
  const [unmergeReviewNeeded, setUnmergeReviewNeeded] = useState<{
    total: number;
    counts: Record<string, number>;
  } | null>(null);
  const [unmergeReviewConfirmed, setUnmergeReviewConfirmed] = useState(false);
  const [unmergeReviewNotes, setUnmergeReviewNotes] = useState("");

  const reload = useCallback(async () => {
    const res = await apiFetch<Patient360Payload>(
      `/api/patients/${encodeURIComponent(patientId)}/360`
    );
    setData(res);
  }, [patientId]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<Patient360Payload>(`/api/patients/${encodeURIComponent(patientId)}/360`)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed loading Patient 360");
      });
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  async function handleAddAllergy(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/patients/${encodeURIComponent(patientId)}/allergies`, {
        method: "POST",
        body: JSON.stringify(allergyForm),
      });
      setAllergyForm({ substance: "", reaction: "", severity: "MODERATE" });
      setNotice("Allergy recorded and audited.");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed recording allergy");
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordVitals(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const payload: Record<string, number> = {};
    if (vitalForm.systolicMmHg) payload.systolicMmHg = Number(vitalForm.systolicMmHg);
    if (vitalForm.diastolicMmHg) payload.diastolicMmHg = Number(vitalForm.diastolicMmHg);
    if (vitalForm.heartRateBpm) payload.heartRateBpm = Number(vitalForm.heartRateBpm);
    if (vitalForm.tempCelsius) payload.tempCelsiusTenths = Math.round(Number(vitalForm.tempCelsius) * 10);
    if (vitalForm.spo2Pct) payload.spo2Pct = Number(vitalForm.spo2Pct);
    if (vitalForm.respRatePerMin) payload.respRatePerMin = Number(vitalForm.respRatePerMin);

    try {
      const res = await apiFetch<{ vital: VitalRow }>(
        `/api/patients/${encodeURIComponent(patientId)}/vitals`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        }
      );
      setVitalForm({
        systolicMmHg: "",
        diastolicMmHg: "",
        heartRateBpm: "",
        tempCelsius: "",
        spo2Pct: "",
        respRatePerMin: "",
      });
      setNotice(
        res.vital.criticalFlag === "CRITICAL"
          ? "CRITICAL vital-sign alert recorded — escalate to attending clinician immediately."
          : "Vital signs recorded with UCUM units."
      );
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed recording vitals");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddAmendment(e: React.FormEvent) {
    e.preventDefault();
    if (!amendTarget) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/consultations/${encodeURIComponent(amendTarget)}/amendments`, {
        method: "POST",
        body: JSON.stringify({
          amendmentText: amendForm.amendmentText,
          reason: amendForm.reason,
          ...(amendForm.addendumDiagnosis.trim()
            ? { addendumDiagnosis: amendForm.addendumDiagnosis.trim() }
            : {}),
        }),
      });
      setAmendTarget(null);
      setAmendForm({ amendmentText: "", reason: "", addendumDiagnosis: "" });
      setNotice("Append-only consultation amendment added. Original signed record untouched.");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed adding amendment");
    } finally {
      setBusy(false);
    }
  }

  async function handleUnmerge(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch("/api/patients/unmerge", {
        method: "POST",
        body: JSON.stringify({
          sourcePatientId: patientId,
          reason: unmergeReason.trim(),
          ...(unmergeReviewNeeded
            ? {
                reviewConfirmed: unmergeReviewConfirmed,
                reviewNotes: unmergeReviewNotes.trim(),
              }
            : {}),
        }),
      });
      setUnmergeOpen(false);
      setUnmergeReason("");
      setUnmergeReviewNeeded(null);
      setUnmergeReviewConfirmed(false);
      setUnmergeReviewNotes("");
      setNotice("Patient record unmerged non-destructively. All UHIDs, notes, and merge history preserved.");
      await reload();
    } catch (err) {
      if (
        err instanceof ClientApiError &&
        err.status === 409 &&
        err.code === "UNMERGE_REQUIRES_CLINICAL_REVIEW"
      ) {
        const d = err.details ?? {};
        const total = typeof d.totalPostMergeActivity === "number" ? d.totalPostMergeActivity : 0;
        const counts =
          d.activityCounts && typeof d.activityCounts === "object"
            ? (d.activityCounts as Record<string, number>)
            : {};
        setUnmergeReviewNeeded({ total, counts });
        setUnmergeReviewConfirmed(false);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : "Failed unmerging patient record");
      }
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return error ? (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        {error}
      </div>
    ) : null;
  }

  const activeAllergies = data.allergies.filter((a) => a.status === "ACTIVE");

  return (
    <section className="space-y-5">
      {data.patient.mergedInto && (
        <div role="alert" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <GitMerge className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-bold">Merged Record — Read-Only Historical Archive</p>
                <p>
                  This profile was non-destructively merged into{" "}
                  <Link href={`/patients/${data.patient.mergedInto.id}`} className="font-semibold underline">
                    {data.patient.mergedInto.uhid} · {data.patient.mergedInto.fullName}
                  </Link>
                  .
                </p>
              </div>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setUnmergeOpen((v) => !v)}
                className="rounded-md border border-amber-600 bg-white px-3 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-100"
              >
                {unmergeOpen ? "Cancel Unmerge" : "Unmerge Record (Admin)"}
              </button>
            )}
          </div>

          {isAdmin && unmergeOpen && (
            <form onSubmit={(e) => void handleUnmerge(e)} className="space-y-2 border-t border-amber-200 pt-3 text-xs">
              <div>
                <label htmlFor="unmerge-reason" className="block font-semibold text-amber-950">
                  Reason for Unmerge (&gt;= 5 characters) *
                </label>
                <input
                  id="unmerge-reason"
                  required
                  minLength={5}
                  value={unmergeReason}
                  onChange={(e) => setUnmergeReason(e.target.value)}
                  placeholder="e.g. Incorrect merge identified during identity audit"
                  className="mt-1 w-full rounded border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              {unmergeReviewNeeded && (
                <div className="space-y-2 rounded border border-red-300 bg-red-50 p-3 text-red-950">
                  <p className="font-semibold">
                    Post-merge clinical activity detected ({unmergeReviewNeeded.total} event(s)):{" "}
                    {Object.entries(unmergeReviewNeeded.counts)
                      .filter(([, count]) => count > 0)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(", ")}
                  </p>
                  <label htmlFor="unmerge-review-confirmed" className="flex items-start gap-2 font-medium">
                    <input
                      id="unmerge-review-confirmed"
                      type="checkbox"
                      checked={unmergeReviewConfirmed}
                      onChange={(e) => setUnmergeReviewConfirmed(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-red-400"
                    />
                    <span>I have reviewed post-merge clinical records across both UHIDs and approve non-destructive unmerge.</span>
                  </label>
                  <textarea
                    id="unmerge-review-notes"
                    required
                    minLength={10}
                    rows={2}
                    aria-label="Clinical reconciliation review notes"
                    value={unmergeReviewNotes}
                    onChange={(e) => setUnmergeReviewNotes(e.target.value)}
                    placeholder="Document clinician/identity reconciliation review (>= 10 characters)"
                    className="w-full rounded border border-red-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded bg-amber-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-900 disabled:opacity-60"
                >
                  Confirm Non-Destructive Unmerge
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div aria-live="polite" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          {notice}
        </div>
      )}

      {/* Clinical Allergies (Hidden from RECEPTION) */}
      {!data.clinicalRedacted && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <ShieldAlert className="h-5 w-5 text-red-700" aria-hidden="true" />
            Allergies &amp; Safety Alerts ({activeAllergies.length} active)
          </h2>
          <p className="mt-1 text-xs text-slate-500">{data.disclaimer}</p>
          <div className="mt-3 space-y-2">
            {data.allergies.length === 0 ? (
              <p className="text-sm text-slate-500">No allergies recorded yet.</p>
            ) : (
              data.allergies.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-sm"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{a.substance}</span> —{" "}
                    <span className="text-slate-700">{a.reaction}</span>
                    <p className="text-xs text-slate-500">
                      Recorded by {a.recordedBy.name} ({a.recordedBy.role})
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={a.severity} />
                    <StatusBadge status={a.status} />
                  </div>
                </div>
              ))
            )}
          </div>
          {canWriteAllergy && !data.patient.mergedIntoPatientId && (
            <form onSubmit={(e) => void handleAddAllergy(e)} className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-100 pt-4 sm:grid-cols-4">
              <div>
                <label htmlFor="allergy-substance" className="sr-only">Substance</label>
                <input
                  id="allergy-substance"
                  required
                  minLength={2}
                  placeholder="Substance (e.g., Penicillin)"
                  value={allergyForm.substance}
                  onChange={(e) => setAllergyForm((f) => ({ ...f, substance: e.target.value }))}
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label htmlFor="allergy-reaction" className="sr-only">Reaction</label>
                <input
                  id="allergy-reaction"
                  required
                  minLength={2}
                  placeholder="Reaction (e.g., Rash)"
                  value={allergyForm.reaction}
                  onChange={(e) => setAllergyForm((f) => ({ ...f, reaction: e.target.value }))}
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label htmlFor="allergy-severity" className="sr-only">Severity</label>
                <select
                  id="allergy-severity"
                  value={allergyForm.severity}
                  onChange={(e) => setAllergyForm((f) => ({ ...f, severity: e.target.value as AllergyRow["severity"] }))}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="MILD">Mild</option>
                  <option value="MODERATE">Moderate</option>
                  <option value="SEVERE">Severe</option>
                  <option value="LIFE_THREATENING">Life-Threatening</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-red-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
              >
                Add Allergy
              </button>
            </form>
          )}
        </div>
      )}

      {/* Vitals (UCUM-encoded, append-only) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <Activity className="h-5 w-5 text-teal-700" aria-hidden="true" />
          Vitals &amp; Observations (UCUM Units · Append-Only)
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Valid UCUM units do not guarantee clinical safety or device calibration. Threshold alerts use unvalidated adult-only screening ranges (no pediatric or obstetric adjustment); verify manually for all patients. Stored integer tenths are displayed in standard Cel / cm units.
        </p>
        {data.patient.ageYears < 18 && (
          <div role="alert" className="mt-2 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            Pediatric patient ({data.patient.ageYears}y): automated vital-sign alerts are adult-only and must NOT be relied on for pediatric escalation.
          </div>
        )}

        {!data.patient.mergedIntoPatientId && (
          <form onSubmit={(e) => void handleRecordVitals(e)} className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-7">
            <div>
              <label htmlFor="v-sbp" className="block text-[11px] font-medium text-slate-600">SBP (mm[Hg])</label>
              <input id="v-sbp" type="number" value={vitalForm.systolicMmHg} onChange={(e) => setVitalForm((f) => ({ ...f, systolicMmHg: e.target.value }))} className="w-full rounded border border-slate-300 px-2 py-1 text-sm" />
            </div>
            <div>
              <label htmlFor="v-dbp" className="block text-[11px] font-medium text-slate-600">DBP (mm[Hg])</label>
              <input id="v-dbp" type="number" value={vitalForm.diastolicMmHg} onChange={(e) => setVitalForm((f) => ({ ...f, diastolicMmHg: e.target.value }))} className="w-full rounded border border-slate-300 px-2 py-1 text-sm" />
            </div>
            <div>
              <label htmlFor="v-hr" className="block text-[11px] font-medium text-slate-600">HR (/min)</label>
              <input id="v-hr" type="number" value={vitalForm.heartRateBpm} onChange={(e) => setVitalForm((f) => ({ ...f, heartRateBpm: e.target.value }))} className="w-full rounded border border-slate-300 px-2 py-1 text-sm" />
            </div>
            <div>
              <label htmlFor="v-temp" className="block text-[11px] font-medium text-slate-600">Temp (Cel)</label>
              <input id="v-temp" type="number" step="0.1" value={vitalForm.tempCelsius} onChange={(e) => setVitalForm((f) => ({ ...f, tempCelsius: e.target.value }))} className="w-full rounded border border-slate-300 px-2 py-1 text-sm" />
            </div>
            <div>
              <label htmlFor="v-spo2" className="block text-[11px] font-medium text-slate-600">SpO2 (%)</label>
              <input id="v-spo2" type="number" value={vitalForm.spo2Pct} onChange={(e) => setVitalForm((f) => ({ ...f, spo2Pct: e.target.value }))} className="w-full rounded border border-slate-300 px-2 py-1 text-sm" />
            </div>
            <div>
              <label htmlFor="v-rr" className="block text-[11px] font-medium text-slate-600">RR (/min)</label>
              <input id="v-rr" type="number" value={vitalForm.respRatePerMin} onChange={(e) => setVitalForm((f) => ({ ...f, respRatePerMin: e.target.value }))} className="w-full rounded border border-slate-300 px-2 py-1 text-sm" />
            </div>
            <div className="flex items-end">
              <button type="submit" disabled={busy} className="w-full rounded bg-teal-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
                Record
              </button>
            </div>
          </form>
        )}

        <div className="mt-4 space-y-2">
          {data.vitals.length === 0 ? (
            <p className="text-sm text-slate-500">No vitals recorded yet.</p>
          ) : (
            data.vitals.map((v) => (
              <div key={v.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-3 font-medium text-slate-800">
                    {(v.systolicMmHg != null || v.diastolicMmHg != null) && (
                      <span>BP: {v.systolicMmHg ?? "—"}/{v.diastolicMmHg ?? "—"} mm[Hg]</span>
                    )}
                    {v.heartRateBpm != null && <span>HR: {v.heartRateBpm} /min</span>}
                    {v.tempCelsiusTenths != null && <span>Temp: {(v.tempCelsiusTenths / 10).toFixed(1)} Cel</span>}
                    {v.spo2Pct != null && <span>SpO2: {v.spo2Pct}%</span>}
                    {v.respRatePerMin != null && <span>RR: {v.respRatePerMin} /min</span>}
                  </div>
                  <StatusBadge status={v.criticalFlag} />
                </div>
                {Array.isArray(v.alerts) && v.alerts.length > 0 && (
                  <ul className="mt-1.5 space-y-1">
                    {v.alerts.map((al, i) => (
                      <li key={i} className={`flex items-center gap-1 font-medium ${al.level === "CRITICAL" ? "text-red-800" : "text-amber-900"}`}>
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {al.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Medication Reconciliation & Amendments (Clinical Staff Only) */}
      {!data.clinicalRedacted && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Pill className="h-5 w-5 text-teal-700" aria-hidden="true" />
              Recent Medications (90-Day Reconciliation)
            </h2>
            <div className="mt-3 space-y-2 text-sm">
              {data.recentMedications.length === 0 ? (
                <p className="text-slate-500">No recent prescriptions in the last 90 days.</p>
              ) : (
                data.recentMedications.map((m) => (
                  <div key={m.id} className="rounded-lg border border-slate-200 p-2.5">
                    <p className="font-semibold text-slate-900">
                      {m.medicineName} · {m.dosage}
                    </p>
                    <p className="text-xs text-slate-600">
                      {m.frequency} · {m.duration} · {m.consultation.doctor.name}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <FilePlus2 className="h-5 w-5 text-teal-700" aria-hidden="true" />
              Signed Consultations &amp; Amendments
            </h2>
            <div className="mt-3 space-y-3 text-sm">
              {data.consultations.length === 0 ? (
                <p className="text-slate-500">No signed consultations visible.</p>
              ) : (
                data.consultations.map((c) => (
                  <div key={c.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {c.diagnosis} {c.icd10Code ? `(${c.icd10Code})` : ""}
                        </p>
                        <p className="text-xs text-slate-500">{c.doctor.name}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <a
                          href={`/print/consultations/${encodeURIComponent(c.id)}`}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Print Rx
                        </a>
                        {canAmend && (
                          <button
                            type="button"
                            onClick={() => setAmendTarget(c.id)}
                            className="rounded border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                          >
                            Add Addendum
                          </button>
                        )}
                      </div>
                    </div>
                    {c.allergyConflictAcked && (
                      <p className="mt-1.5 rounded bg-amber-50 px-2 py-1 text-xs font-medium text-amber-950">
                        Allergy override acknowledged: {c.allergyConflictReason}
                      </p>
                    )}
                    {c.amendments.length > 0 && (
                      <ul className="mt-2 space-y-1.5 border-t border-slate-100 pt-2 text-xs">
                        {c.amendments.map((am) => (
                          <li key={am.id} className="rounded bg-slate-50 p-2">
                            <p className="font-medium text-slate-900">{am.amendmentText}</p>
                            <p className="text-slate-600">
                              Reason: {am.reason} · {am.author.name}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))
              )}
            </div>

            {amendTarget && (
              <form onSubmit={(e) => void handleAddAmendment(e)} className="mt-4 space-y-2 rounded-lg border border-teal-200 bg-teal-50/40 p-3">
                <p className="text-xs font-semibold text-teal-900">Append-Only Clinical Addendum</p>
                <textarea
                  required
                  minLength={5}
                  rows={2}
                  aria-label="Addendum note"
                  placeholder="Addendum note..."
                  value={amendForm.amendmentText}
                  onChange={(e) => setAmendForm((f) => ({ ...f, amendmentText: e.target.value }))}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
                <input
                  required
                  minLength={5}
                  aria-label="Reason for addendum"
                  placeholder="Reason for addendum (>= 5 chars)"
                  value={amendForm.reason}
                  onChange={(e) => setAmendForm((f) => ({ ...f, reason: e.target.value }))}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setAmendTarget(null)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium">Cancel</button>
                  <button type="submit" disabled={busy} className="rounded bg-teal-700 px-3 py-1 text-xs font-semibold text-white">Save Addendum</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
