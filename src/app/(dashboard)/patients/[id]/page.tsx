"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, AlertCircle, CheckCircle2, Edit3 } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { useDashboardUser } from "@/components/DashboardAuthProvider";
import { formatDateOnly, formatDateTime, formatInr } from "@/lib/format";
import { StatusBadge } from "@/components/StatusBadge";
import { JourneyRail } from "@/components/JourneyRail";
import { Patient360Panel } from "@/components/Patient360Panel";
import { EhrDocumentsPanel } from "@/components/EhrDocumentsPanel";
import { PatientJourneyPanel } from "@/components/PatientJourneyPanel";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface PatientProfileData {
  id: string;
  uhid: string;
  fullName: string;
  ageYears: number;
  dateOfBirth: string | null;
  gender: "MALE" | "FEMALE" | "OTHER";
  phone: string | null;
  address: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  createdAt: string;
  appointments: Array<{
    id: string;
    department: string;
    scheduledAt: string;
    reason: string;
    status: string;
    doctor: { id: string; name: string; department: string };
    consultation: {
      id: string;
      redacted?: boolean;
      symptoms?: string;
      diagnosis?: string;
      notes?: string;
      advice?: string;
      prescriptions?: Array<{
        id: string;
        medicineName: string;
        dosage: string;
        frequency: string;
        duration: string;
      }>;
    } | null;
  }>;
  admissions: Array<{
    id: string;
    department: string;
    admissionAt: string;
    reason: string;
    status: string;
    attendingDoctor: { name: string };
    bed: { bedNumber: string; ward: { name: string } };
    discharge: {
      id: string;
      dischargeAt: string;
      diagnosis: string;
      summary: string;
      advice: string;
      followUp: string | null;
      adminOverrideUsed: boolean;
      overrideReason: string | null;
    } | null;
    bill: {
      id: string;
      billNumber: string;
      grandTotalPaise: number;
      amountPaidPaise: number;
      balancePaise: number;
      paymentStatus: string;
    } | null;
  }>;
  bills: Array<{
    id: string;
    billNumber: string;
    grandTotalPaise: number;
    amountPaidPaise: number;
    balancePaise: number;
    paymentStatus: string;
    createdAt: string;
    items: Array<{
      id: string;
      category: string;
      description: string;
      quantity: number;
      totalPaise: number;
    }>;
    payments: Array<{
      id: string;
      amountPaise: number;
      mode: string;
      paidAt: string;
      reference: string | null;
    }>;
  }>;
}

export default function PatientProfilePage() {
  const params = useParams<{ id: string }>();
  const id = params.id;

  const { role } = useDashboardUser();
  const [patient, setPatient] = useState<PatientProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const [editPhone, setEditPhone] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editEmergencyName, setEditEmergencyName] = useState("");
  const [editEmergencyPhone, setEditEmergencyPhone] = useState("");
  const [saving, setSaving] = useState(false);

  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    apiFetch<{ patient: PatientProfileData }>(`/api/patients/${id}`)
      .then((data) => {
        if (!active) return;
        setPatient(data.patient);
        setEditPhone(data.patient.phone ?? "");
        setEditAddress(data.patient.address ?? "");
        setEditEmergencyName(data.patient.emergencyContactName ?? "");
        setEditEmergencyPhone(data.patient.emergencyContactPhone ?? "");
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load patient profile"
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, refreshTick]);

  const reloadProfile = useCallback(() => setRefreshTick((n) => n + 1), []);

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/patients/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          phone: editPhone,
          address: editAddress,
          emergencyContactName: editEmergencyName,
          emergencyContactPhone: editEmergencyPhone,
        }),
      });
      setEditing(false);
      setSuccess("Patient contact details updated.");
      reloadProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update patient");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <SkeletonTable rows={5} label="Loading patient profile..." />;
  }

  if (!patient) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        {error || "Patient record not found."}
      </div>
    );
  }

  const canWrite = role === "ADMIN" || role === "RECEPTION";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/patients"
            aria-label="Back to patients"
            className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold text-slate-900">
                {patient.fullName}
              </h1>
              <span className="rounded-md bg-teal-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-teal-800 ring-1 ring-teal-200">
                {patient.uhid}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {patient.ageYears} yrs • {patient.gender} • Registered{" "}
              {formatDateOnly(patient.createdAt)}
            </p>
          </div>
        </div>

        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Edit3 className="h-4 w-4" />
              <span>{editing ? "Cancel Edit" : "Edit Contact"}</span>
            </button>
            <Link
              href={`/appointments?patientId=${patient.id}`}
              className="rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-teal-800"
            >
              + Book Appointment
            </Link>
            <Link
              href={`/admissions?patientId=${patient.id}`}
              className="rounded-lg border border-blue-300 bg-blue-50 px-3.5 py-2 text-sm font-medium text-blue-800 hover:bg-blue-100"
            >
              + Admit IPD
            </Link>
          </div>
        )}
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
          className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      <JourneyRail
        uhid={patient.uhid}
        appointments={patient.appointments}
        consultationsCount={
          patient.appointments.filter((a) => Boolean(a.consultation)).length
        }
        admissions={patient.admissions}
        bills={patient.bills}
      />

      {/* Demographics Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        {editing ? (
          <form onSubmit={handleSaveEdit} className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="edit-patient-phone"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Phone
              </label>
              <input
                id="edit-patient-phone"
                required
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="edit-patient-address"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Address
              </label>
              <input
                id="edit-patient-address"
                required
                value={editAddress}
                onChange={(e) => setEditAddress(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="edit-patient-emergency-name"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Emergency Contact Name
              </label>
              <input
                id="edit-patient-emergency-name"
                required
                value={editEmergencyName}
                onChange={(e) => setEditEmergencyName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="edit-patient-emergency-phone"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Emergency Contact Phone
              </label>
              <input
                id="edit-patient-emergency-phone"
                required
                value={editEmergencyPhone}
                onChange={(e) => setEditEmergencyPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {saving ? "Saving..." : "Update Patient"}
              </button>
            </div>
          </form>
        ) : (
          <div className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="text-xs font-medium uppercase text-slate-500">Phone</p>
              <p className="mt-1 font-medium text-slate-900">
                {patient.phone ?? "Restricted"}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase text-slate-500">
                Date of Birth
              </p>
              <p className="mt-1 text-slate-800">
                {formatDateOnly(patient.dateOfBirth)}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase text-slate-500">Address</p>
              <p className="mt-1 text-slate-800">
                {patient.address ?? "Restricted"}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase text-slate-500">
                Emergency Contact
              </p>
              <p className="mt-1 text-slate-800">
                {patient.emergencyContactName
                  ? `${patient.emergencyContactName} (${patient.emergencyContactPhone})`
                  : "Restricted"}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Appointments & Consultations */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">
          Appointments &amp; Consultations ({patient.appointments.length})
        </h2>
        {patient.appointments.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            No appointments recorded for this patient.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {patient.appointments.map((appt) => (
              <div
                key={appt.id}
                className="rounded-lg border border-slate-200 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-slate-900">
                      {appt.doctor.name} •{" "}
                      <span className="text-slate-600">{appt.department}</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {formatDateTime(appt.scheduledAt)} — {appt.reason}
                    </p>
                  </div>
                  <StatusBadge status={appt.status} />
                </div>

                {appt.consultation &&
                  (appt.consultation.redacted ? (
                    <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                      Consultation recorded (clinical notes &amp; prescription visible only to Doctors &amp; Admin).
                    </div>
                  ) : (
                    <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                      <p>
                        <span className="font-semibold">Symptoms:</span>{" "}
                        {appt.consultation.symptoms}
                      </p>
                      <p className="mt-1">
                        <span className="font-semibold">Diagnosis:</span>{" "}
                        {appt.consultation.diagnosis}
                      </p>
                      <p className="mt-1">
                        <span className="font-semibold">Notes:</span>{" "}
                        {appt.consultation.notes}
                      </p>
                      <p className="mt-1">
                        <span className="font-semibold">Advice:</span>{" "}
                        {appt.consultation.advice}
                      </p>
                      {appt.consultation.prescriptions &&
                        appt.consultation.prescriptions.length > 0 && (
                          <div className="mt-2">
                            <span className="font-semibold">Prescriptions:</span>
                            <ul className="mt-1 list-disc pl-5">
                              {appt.consultation.prescriptions.map((rx) => (
                                <li key={rx.id}>
                                  {rx.medicineName} ({rx.dosage}, {rx.frequency} for{" "}
                                  {rx.duration})
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                    </div>
                  ))}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Admissions & Discharges */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">
          IPD Admissions &amp; Discharge History ({patient.admissions.length})
        </h2>
        {patient.admissions.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            No inpatient admissions recorded.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {patient.admissions.map((adm) => (
              <div
                key={adm.id}
                className="rounded-lg border border-slate-200 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-slate-900">
                      Bed{" "}
                      <span className="font-mono">{adm.bed.bedNumber}</span> (
                      {adm.bed.ward.name}) • {adm.attendingDoctor.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      Admitted {formatDateTime(adm.admissionAt)} — {adm.reason}
                    </p>
                  </div>
                  <StatusBadge status={adm.status} />
                </div>

                {adm.discharge && (
                  <div className="mt-3 rounded-lg bg-emerald-50/70 p-3 text-xs text-slate-700">
                    <p className="font-semibold text-emerald-900">
                      Discharged on {formatDateTime(adm.discharge.dischargeAt)}
                      {adm.discharge.adminOverrideUsed &&
                        " (Admin Dues Override Applied)"}
                    </p>
                    <p className="mt-1">
                      <span className="font-semibold">Final Diagnosis:</span>{" "}
                      {adm.discharge.diagnosis}
                    </p>
                    <p className="mt-1">
                      <span className="font-semibold">Summary:</span>{" "}
                      {adm.discharge.summary}
                    </p>
                    <p className="mt-1">
                      <span className="font-semibold">Advice:</span>{" "}
                      {adm.discharge.advice}
                    </p>
                    {adm.discharge.followUp && (
                      <p className="mt-1">
                        <span className="font-semibold">Follow-up:</span>{" "}
                        {adm.discharge.followUp}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Slice E Patient 360° Clinical Safety, Allergies, UCUM Vitals & Amendments */}
      <Patient360Panel patientId={id} />

      {/* Slice 4 Structured EHR Conditions, Active Medications & Versioned Documents */}
      <EhrDocumentsPanel patientId={id} />

      {/* Slice 15 Unified Chronological Patient Journey (Excludes MentalHealthNote) */}
      <PatientJourneyPanel patientId={id} />

      {/* Billing & Payments (Hidden from Doctor role) */}
      {role !== "DOCTOR" && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Billing &amp; Payment History ({patient.bills.length})
          </h2>
          {patient.bills.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No bills created yet.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {patient.bills.map((bill) => (
                <div
                  key={bill.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900">
                        {bill.billNumber}
                      </span>
                      <StatusBadge status={bill.paymentStatus} />
                    </div>
                    <p className="mt-1 text-xs tabular-nums text-slate-600">
                      Total {formatInr(bill.grandTotalPaise)} • Paid{" "}
                      {formatInr(bill.amountPaidPaise)} • Balance{" "}
                      <span className="font-semibold text-slate-900">
                        {formatInr(bill.balancePaise)}
                      </span>
                    </p>
                  </div>

                  {canWrite && (
                    <Link
                      href={`/billing/${bill.id}`}
                      className="rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100"
                    >
                      Open Bill Details
                    </Link>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
