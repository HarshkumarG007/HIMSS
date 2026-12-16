"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Stethoscope, Plus, Trash2, AlertCircle, CheckCircle2 } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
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

function ConsultationsContent() {
  const searchParams = useSearchParams();
  const initialApptId = searchParams.get("appointmentId") || "";

  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [selectedId, setSelectedId] = useState(initialApptId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [symptoms, setSymptoms] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [notes, setNotes] = useState("");
  const [advice, setAdvice] = useState("");
  const [prescriptions, setPrescriptions] = useState<PrescriptionRow[]>([
    { medicineName: "", dosage: "", frequency: "", duration: "", instructions: "" },
  ]);
  const [saving, setSaving] = useState(false);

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
    if (!selectedId) return;
    apiFetch<{
      appointment: {
        consultation: {
          symptoms: string;
          diagnosis: string;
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
    }>(`/api/appointments/${selectedId}`)
      .then((d) => {
        const c = d.appointment.consultation;
        if (c) {
          setSymptoms(c.symptoms);
          setDiagnosis(c.diagnosis);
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
              : [
                  {
                    medicineName: "",
                    dosage: "",
                    frequency: "",
                    duration: "",
                    instructions: "",
                  },
                ]
          );
        } else {
          setSymptoms("");
          setDiagnosis("");
          setNotes("");
          setAdvice("");
          setPrescriptions([
            {
              medicineName: "",
              dosage: "",
              frequency: "",
              duration: "",
              instructions: "",
            },
          ]);
        }
      })
      .catch(() => {});
  }, [selectedId]);

  function addPrescriptionRow() {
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
    setPrescriptions((prev) =>
      prev.map((row, i) => (i === index ? { ...row, [field]: value } : row))
    );
  }

  function removePrescriptionRow(index: number) {
    setPrescriptions((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;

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
          notes,
          advice,
          prescriptions: cleanedPrescriptions,
        }),
      });
      setSuccess(
        "Consultation & prescription saved. Appointment marked as COMPLETED."
      );
      reloadAppointments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save consultation");
    } finally {
      setSaving(false);
    }
  }

  const selectedAppt = appointments.find((a) => a.id === selectedId);
  const isConsultationLocked = selectedAppt?.status === "COMPLETED";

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
                  onClick={() => setSelectedId(a.id)}
                  className={`w-full rounded-lg border p-3 text-left text-xs transition ${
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
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {selectedAppt.patient.fullName} ({selectedAppt.patient.uhid})
                  </h2>
                  <p className="text-xs text-slate-500">
                    {selectedAppt.doctor.name} • {selectedAppt.department} •{" "}
                    {formatDateTime(selectedAppt.scheduledAt)}
                  </p>
                </div>
                <StatusBadge status={selectedAppt.status} />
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

            <div className="flex justify-end pt-2">
              {isConsultationLocked ? (
                <span className="rounded-lg border border-slate-200 bg-slate-100 px-4 py-2 text-xs font-medium text-slate-700">
                  Consultation completed and locked (read-only)
                </span>
              ) : (
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  {saving ? "Saving..." : "Save Consultation & Complete Visit"}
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
