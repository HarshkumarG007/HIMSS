"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Stethoscope, Plus, Trash2, AlertCircle, CheckCircle2, ShieldAlert } from "lucide-react";
import { ClientApiError, apiFetch, isAbortError } from "@/lib/client-api";
import { formatDateTime } from "@/lib/format";
import { StatusBadge } from "@/components/StatusBadge";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface AppointmentItem {
  id: string;
  department: string;
  scheduledAt: string;
  reason: string;
  status: string;
  patient: { id: string; uhid: string; fullName: string };
  doctor: { id: string; name: string; department: string };
  consultation: {
    id: string;
    diagnosis: string;
  } | null;
}

interface PrescriptionRow {
  medicineName: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions: string;
}

interface AllergyConflictAlert {
  level: "CRITICAL" | "WARNING";
  kind: string;
  code: string;
  message: string;
  allergyId?: string;
  allergen?: string;
  reaction?: string;
  medicine?: string;
  severity?: string;
}

interface AllergyConflictState {
  conflictDigest: string;
  alerts: AllergyConflictAlert[];
  conflicts: string[];
  disclaimer: string;
  staleMessage?: string;
}

interface PatientBannerInfo {
  id: string;
  uhid: string;
  fullName: string;
  ageYears: number;
  gender: string;
}

interface ActiveAllergySummary {
  id: string;
  substance: string;
  severity: string;
  reaction: string | null;
}

const EMPTY_PRESCRIPTION_ROW: PrescriptionRow = {
  medicineName: "",
  dosage: "",
  frequency: "",
  duration: "",
  instructions: "",
};

function ConsultationsContent() {
  const searchParams = useSearchParams();
  const initialApptId = searchParams.get("appointmentId") || "";

  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [selectedId, setSelectedId] = useState(initialApptId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [detailErrorState, setDetailErrorState] = useState<{ id: string; message: string } | null>(null);
  const [detailRetryTick, setDetailRetryTick] = useState(0);
  const [loadedAppointmentId, setLoadedAppointmentId] = useState<string | null>(null);
  const [patientBanner, setPatientBanner] = useState<PatientBannerInfo | null>(null);
  const [activeAllergies, setActiveAllergies] = useState<ActiveAllergySummary[] | null>(null);
  const [allergyLoadError, setAllergyLoadError] = useState<string | null>(null);
  const detailRequestSeqRef = useRef(0);

  const [symptoms, setSymptoms] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [icd10Code, setIcd10Code] = useState("");
  const [notes, setNotes] = useState("");
  const [advice, setAdvice] = useState("");
  const [prescriptions, setPrescriptions] = useState<PrescriptionRow[]>([
    { ...EMPTY_PRESCRIPTION_ROW },
  ]);
  const [saving, setSaving] = useState(false);

  // Replay-proof interactive allergy conflict acknowledgement (Phase 17.1 P0.2)
  const [allergyConflict, setAllergyConflict] = useState<AllergyConflictState | null>(null);
  const [allergyAckChecked, setAllergyAckChecked] = useState(false);
  const [allergyAckReason, setAllergyAckReason] = useState("");

  const resetAllergyAck = useCallback(() => {
    setAllergyConflict(null);
    setAllergyAckChecked(false);
    setAllergyAckReason("");
  }, []);

  const resetConsultationForm = useCallback(() => {
    resetAllergyAck();
    setSymptoms("");
    setDiagnosis("");
    setIcd10Code("");
    setNotes("");
    setAdvice("");
    setPrescriptions([{ ...EMPTY_PRESCRIPTION_ROW }]);
    setPatientBanner(null);
    setActiveAllergies(null);
    setAllergyLoadError(null);
    setLoadedAppointmentId(null);
    setDetailErrorState(null);
    setError(null);
    setSuccess(null);
  }, [resetAllergyAck]);

  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    apiFetch<{ appointments: AppointmentItem[] }>("/api/appointments")
      .then((data) => {
        if (!active) return;
        const activeList = data.appointments.filter(
          (a) => a.status !== "CANCELLED"
        );
        setAppointments(activeList);
        setSelectedId((prev) => prev || activeList[0]?.id || "");
        setError(null);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load appointments"
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [refreshTick]);

  const reloadAppointments = useCallback(
    () => setRefreshTick((n) => n + 1),
    []
  );

  useEffect(() => {
    const seq = ++detailRequestSeqRef.current;
    if (!selectedId) return;

    const controller = new AbortController();

    apiFetch<{
      appointment: {
        id: string;
        patient: PatientBannerInfo;
        consultation: {
          symptoms: string;
          diagnosis: string;
          icd10Code?: string | null;
          notes: string;
          advice: string;
          prescriptions: Array<{
            medicineName: string;
            dosage: string;
            frequency: string;
            duration: string;
            instructions: string | null;
          }>;
        } | null;
      };
    }>(`/api/appointments/${selectedId}`, { signal: controller.signal })
      .then((d) => {
        if (controller.signal.aborted || seq !== detailRequestSeqRef.current) return;
        const appt = d.appointment;
        resetAllergyAck();
        setPatientBanner(appt.patient);
        setActiveAllergies(null);
        setAllergyLoadError(null);
        const c = appt.consultation;
        if (c) {
          setSymptoms(c.symptoms);
          setDiagnosis(c.diagnosis);
          setIcd10Code(c.icd10Code ?? "");
          setNotes(c.notes);
          setAdvice(c.advice);
          setPrescriptions(
            c.prescriptions.length > 0
              ? c.prescriptions.map((p) => ({
                  medicineName: p.medicineName,
                  dosage: p.dosage,
                  frequency: p.frequency,
                  duration: p.duration,
                  instructions: p.instructions ?? "",
                }))
              : [{ ...EMPTY_PRESCRIPTION_ROW }]
          );
        } else {
          setSymptoms("");
          setDiagnosis("");
          setIcd10Code("");
          setNotes("");
          setAdvice("");
          setPrescriptions([{ ...EMPTY_PRESCRIPTION_ROW }]);
        }
        setLoadedAppointmentId(selectedId);
        setDetailErrorState(null);

        // Load active allergies proactively for persistent PatientIdentityBanner (CH-01 / E-C01)
        apiFetch<{
          allergies: Array<{
            id: string;
            substance: string;
            severity: string;
            reaction: string | null;
            status: string;
          }>;
        }>(`/api/patients/${appt.patient.id}/allergies`, { signal: controller.signal })
          .then((al) => {
            if (controller.signal.aborted || seq !== detailRequestSeqRef.current) return;
            setActiveAllergies(
              al.allergies
                .filter((a) => a.status === "ACTIVE")
                .map(({ id, substance, severity, reaction }) => ({
                  id,
                  substance,
                  severity,
                  reaction,
                }))
            );
            setAllergyLoadError(null);
          })
          .catch((alErr) => {
            if (isAbortError(alErr) || controller.signal.aborted || seq !== detailRequestSeqRef.current) {
              return;
            }
            setActiveAllergies(null);
            setAllergyLoadError(
              alErr instanceof Error ? alErr.message : "Could not load active allergies"
            );
          });
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted || seq !== detailRequestSeqRef.current) {
          return;
        }
        setLoadedAppointmentId(null);
        setPatientBanner(null);
        setDetailErrorState({
          id: selectedId,
          message:
            err instanceof Error
              ? `Could not load patient consultation details: ${err.message}`
              : "Could not load patient consultation details.",
        });
      });

    return () => {
      controller.abort();
    };
  }, [selectedId, detailRetryTick, resetAllergyAck]);

  function addPrescriptionRow() {
    resetAllergyAck();
    setPrescriptions((prev) => [
      ...prev,
      { medicineName: "", dosage: "", frequency: "", duration: "", instructions: "" },
    ]);
  }

  function updatePrescriptionRow(
    index: number,
    field: keyof PrescriptionRow,
    value: string
  ) {
    resetAllergyAck();
    setPrescriptions((prev) =>
      prev.map((row, i) => (i === index ? { ...row, [field]: value } : row))
    );
  }

  function removePrescriptionRow(index: number) {
    resetAllergyAck();
    setPrescriptions((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || detailLoading || detailError || loadedAppointmentId !== selectedId) {
      setError("Patient consultation details are still loading or failed to load. Please retry before saving.");
      return;
    }

    if (allergyConflict && (!allergyAckChecked || allergyAckReason.trim().length < 5)) {
      setError(
        "Review the allergy warning, tick the clinician acknowledgement box, and enter a clinical justification (>= 5 characters) before saving."
      );
      return;
    }

    setSaving(true);
    setError(null);
    setSuccess(null);

    const cleanedPrescriptions = prescriptions.filter(
      (p) => p.medicineName.trim().length > 0
    );

    try {
      await apiFetch("/api/consultations", {
        method: "POST",
        body: JSON.stringify({
          appointmentId: selectedId,
          symptoms,
          diagnosis,
          ...(icd10Code.trim() ? { icd10Code: icd10Code.trim().toUpperCase() } : {}),
          notes,
          advice,
          prescriptions: cleanedPrescriptions,
          ...(allergyConflict && allergyAckChecked && allergyAckReason.trim().length >= 5
            ? {
                allergyConflictAck: {
                  acknowledged: true as const,
                  reason: allergyAckReason.trim(),
                  conflictDigest: allergyConflict.conflictDigest,
                },
              }
            : {}),
        }),
      });
      resetAllergyAck();
      setSuccess(
        "Consultation & prescription saved. Appointment marked as COMPLETED."
      );
      reloadAppointments();
    } catch (err) {
      if (
        err instanceof ClientApiError &&
        err.status === 409 &&
        (err.code === "ALLERGY_CONFLICT_REQUIRES_ACK" ||
          err.code === "ALLERGY_ACK_STALE_OR_MISMATCH")
      ) {
        const d = err.details ?? {};
        const digest = typeof d.conflictDigest === "string" ? d.conflictDigest : "";
        const alerts = Array.isArray(d.alerts) ? (d.alerts as AllergyConflictAlert[]) : [];
        const conflicts = Array.isArray(d.conflicts) ? (d.conflicts as string[]) : [];
        const disclaimer =
          typeof d.disclaimer === "string"
            ? d.disclaimer
            : "Deterministic screening only — final prescribing judgment belongs solely to the licensed clinician.";
        setAllergyAckChecked(false);
        setAllergyAckReason("");
        setAllergyConflict({
          conflictDigest: digest,
          alerts,
          conflicts,
          disclaimer,
          staleMessage:
            err.code === "ALLERGY_ACK_STALE_OR_MISMATCH"
              ? "Your previous acknowledgement expired because the prescription or active allergy profile changed. Please review and re-confirm."
              : undefined,
        });
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : "Failed to save consultation");
      }
    } finally {
      setSaving(false);
    }
  }

  const selectedAppt = appointments.find((a) => a.id === selectedId);
  const detailError =
    selectedId && detailErrorState?.id === selectedId ? detailErrorState.message : null;
  const detailLoading =
    Boolean(selectedId) && loadedAppointmentId !== selectedId && !detailError;
  const isConsultationLocked = selectedAppt?.status === "COMPLETED";
  const isFormBlocked =
    detailLoading || Boolean(detailError) || loadedAppointmentId !== selectedId;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <Stethoscope className="h-6 w-6 text-teal-700" />
          <span>Doctor Consultation Workbench</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Record synthetic visit notes, symptoms, diagnosis, advice, and prescription items. Saving completes the appointment.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{success}</span>
          </div>
          {selectedAppt && (
            <Link
              href={`/patients/${selectedAppt.patient.id}`}
              className="font-medium underline"
            >
              Open Patient Profile
            </Link>
          )}
        </div>
      )}

      {loading ? (
        <SkeletonTable rows={5} label="Loading assigned appointments..." />
      ) : appointments.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          No active appointments available for consultation.
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Appointment List */}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-1">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-600">
              Assigned Appointments
            </h2>
            <div className="space-y-2">
              {appointments.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    if (a.id === selectedId) {
                      if (detailError || loadedAppointmentId !== selectedId) {
                        setDetailRetryTick((n) => n + 1);
                      }
                      return;
                    }
                    resetConsultationForm();
                    setSelectedId(a.id);
                  }}
                  className={`w-full rounded-lg border p-3 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-60 ${
                    selectedId === a.id
                      ? "border-teal-600 bg-teal-50/70"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {a.patient.fullName}
                    </span>
                    <StatusBadge status={a.status} />
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-slate-500">
                    {a.patient.uhid} • {formatDateTime(a.scheduledAt)}
                  </p>
                  <p className="mt-1 text-slate-600">{a.reason}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Consultation Form */}
          <form
            onSubmit={handleSave}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2"
          >
            {selectedAppt && (
              <div className="space-y-2 border-b border-slate-200 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      {selectedAppt.patient.fullName} ({selectedAppt.patient.uhid})
                    </h2>
                    <p className="text-xs text-slate-500">
                      {patientBanner && patientBanner.id === selectedAppt.patient.id
                        ? `${patientBanner.ageYears} yrs • ${patientBanner.gender} • `
                        : ""}
                      {selectedAppt.doctor.name} • {selectedAppt.department} •{" "}
                      {formatDateTime(selectedAppt.scheduledAt)}
                    </p>
                  </div>
                  <StatusBadge status={selectedAppt.status} />
                </div>
                {detailLoading && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="text-xs text-slate-500"
                  >
                    Loading patient record &amp; active allergies...
                  </div>
                )}
                {detailError && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                  >
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{detailError} Saving is disabled until the record loads cleanly.</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDetailErrorState(null);
                        setDetailRetryTick((n) => n + 1);
                      }}
                      className="rounded border border-red-300 bg-white px-2 py-0.5 text-xs font-medium text-red-700 hover:bg-red-100"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!detailLoading && !detailError && allergyLoadError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800"
                  >
                    Allergy banner unavailable: {allergyLoadError}. Verify allergies in Patient 360 before prescribing.
                  </div>
                )}
                {!detailLoading && !detailError && activeAllergies && (
                  <div
                    className={`rounded-lg border px-3 py-1.5 text-xs ${
                      activeAllergies.length > 0
                        ? "border-red-200 bg-red-50 text-red-800"
                        : "border-slate-200 bg-slate-50 text-slate-600"
                    }`}
                  >
                    {activeAllergies.length > 0 ? (
                      <span className="font-semibold">
                        Active Allergies:{" "}
                        {activeAllergies
                          .map((a) => `${a.substance} (${a.severity})`)
                          .join(", ")}
                      </span>
                    ) : (
                      <span>No active allergies documented (verify verbally with patient).</span>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="consult-symptoms"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Presenting Symptoms *
                </label>
                <textarea
                  id="consult-symptoms"
                  required
                  rows={3}
                  value={symptoms}
                  onChange={(e) => setSymptoms(e.target.value)}
                  placeholder="e.g. High fever for 3 days, mild headache"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
                />
              </div>
              <div>
                <label
                  htmlFor="consult-diagnosis"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Provisional / Clinical Diagnosis *
                </label>
                <textarea
                  id="consult-diagnosis"
                  required
                  rows={3}
                  value={diagnosis}
                  onChange={(e) => setDiagnosis(e.target.value)}
                  placeholder="e.g. Acute Viral Pyrexia (synthetic)"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="consult-notes"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Visit Notes *
                </label>
                <textarea
                  id="consult-notes"
                  required
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Vitals stable, advised hydration & observation"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
                />
              </div>
              <div>
                <label
                  htmlFor="consult-advice"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Patient Advice / Follow-Up *
                </label>
                <textarea
                  id="consult-advice"
                  required
                  rows={3}
                  value={advice}
                  onChange={(e) => setAdvice(e.target.value)}
                  placeholder="Adequate rest, monitor temperature, review if persistent"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
                />
              </div>
            </div>

            {/* Prescriptions */}
            <div className="space-y-3 border-t border-slate-200 pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Prescription Items (Synthetic Demo Only)
                </h3>
                <button
                  type="button"
                  onClick={addPrescriptionRow}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Medicine</span>
                </button>
              </div>

              {prescriptions.map((rx, idx) => (
                <div
                  key={idx}
                  className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-5"
                >
                  <input
                    aria-label={`Medicine name for row ${idx + 1}`}
                    placeholder="Medicine name"
                    value={rx.medicineName}
                    onChange={(e) =>
                      updatePrescriptionRow(idx, "medicineName", e.target.value)
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    aria-label={`Dosage for row ${idx + 1}`}
                    placeholder="Dosage (e.g. 500mg)"
                    value={rx.dosage}
                    onChange={(e) =>
                      updatePrescriptionRow(idx, "dosage", e.target.value)
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    aria-label={`Frequency for row ${idx + 1}`}
                    placeholder="Freq (e.g. 1-0-1)"
                    value={rx.frequency}
                    onChange={(e) =>
                      updatePrescriptionRow(idx, "frequency", e.target.value)
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    aria-label={`Duration for row ${idx + 1}`}
                    placeholder="Duration (e.g. 5 days)"
                    value={rx.duration}
                    onChange={(e) =>
                      updatePrescriptionRow(idx, "duration", e.target.value)
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      aria-label={`Instructions for row ${idx + 1}`}
                      placeholder="Instructions"
                      value={rx.instructions}
                      onChange={(e) =>
                        updatePrescriptionRow(idx, "instructions", e.target.value)
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    {prescriptions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removePrescriptionRow(idx)}
                        className="rounded p-1.5 text-red-600 hover:bg-red-50"
                        aria-label="Remove prescription row"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="consult-icd10"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  ICD-10-CM Code (optional)
                </label>
                <input
                  id="consult-icd10"
                  value={icd10Code}
                  onChange={(e) => setIcd10Code(e.target.value)}
                  placeholder="e.g. J02.9"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase outline-none focus:border-teal-600"
                />
              </div>
            </div>

            {allergyConflict && (
              <div
                role="alert"
                aria-live="assertive"
                className="space-y-3 rounded-xl border-2 border-red-400 bg-red-50 p-4 text-sm text-red-950"
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
                  <div>
                    <h3 className="font-bold text-red-900">
                      Allergy Conflict Detected — Explicit Clinician Override Required
                    </h3>
                    {allergyConflict.staleMessage && (
                      <p className="mt-1 rounded bg-amber-100 px-2 py-1 text-xs font-medium text-amber-950">
                        {allergyConflict.staleMessage}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-red-800">{allergyConflict.disclaimer}</p>
                  </div>
                </div>

                <ul className="space-y-1.5 rounded-lg border border-red-200 bg-white p-3 text-xs">
                  {(allergyConflict.alerts.length > 0
                    ? allergyConflict.alerts.map((a) => ({
                        key: `${a.allergyId ?? a.code}-${a.medicine ?? ""}`,
                        text: a.message,
                        meta: a.severity ? `Severity: ${a.severity}` : a.level,
                      }))
                    : allergyConflict.conflicts.map((msg, i) => ({
                        key: String(i),
                        text: msg,
                        meta: "ALLERGY_CONFLICT",
                      }))
                  ).map((item) => (
                    <li key={item.key} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-red-900">{item.text}</span>
                      <span className="rounded bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800">
                        {item.meta}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="space-y-2 border-t border-red-200 pt-3">
                  <label
                    htmlFor="allergy-ack-checkbox"
                    className="flex items-start gap-2 text-xs font-semibold text-red-950"
                  >
                    <input
                      id="allergy-ack-checkbox"
                      type="checkbox"
                      checked={allergyAckChecked}
                      onChange={(e) => setAllergyAckChecked(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-red-400"
                    />
                    <span>
                      I am the authorized prescribing clinician. I have reviewed every allergy conflict above and accept clinical responsibility for proceeding. (Bound to this exact prescription — any edit clears this acknowledgement.)
                    </span>
                  </label>
                  <div>
                    <label
                      htmlFor="allergy-ack-reason"
                      className="mb-1 block text-xs font-medium text-red-900"
                    >
                      Mandatory Clinical Justification (&gt;= 5 characters) *
                    </label>
                    <textarea
                      id="allergy-ack-reason"
                      required
                      minLength={5}
                      maxLength={400}
                      rows={2}
                      value={allergyAckReason}
                      onChange={(e) => setAllergyAckReason(e.target.value)}
                      placeholder="Document clinical rationale (e.g. negative challenge test, prior tolerance, alternative contraindicated)"
                      className="w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-xs outline-none focus:border-red-600"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2">
              {isConsultationLocked ? (
                <span className="rounded-lg border border-slate-200 bg-slate-100 px-4 py-2 text-xs font-medium text-slate-700">
                  Consultation completed and locked (read-only)
                </span>
              ) : (
                <button
                  type="submit"
                  disabled={saving || isFormBlocked}
                  className={`rounded-lg px-5 py-2.5 text-sm font-medium text-white disabled:opacity-60 ${
                    allergyConflict
                      ? "bg-red-700 hover:bg-red-800"
                      : "bg-teal-700 hover:bg-teal-800"
                  }`}
                >
                  {saving
                    ? "Saving..."
                    : allergyConflict
                      ? "Confirm Allergy Override & Save Consultation"
                      : "Save Consultation & Complete Visit"}
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function ConsultationsPage() {
  return (
    <Suspense fallback={<SkeletonTable rows={5} label="Loading consultations..." />}>
      <ConsultationsContent />
    </Suspense>
  );
}
