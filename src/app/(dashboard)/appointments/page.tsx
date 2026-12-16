"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarClock, Plus, AlertCircle, CheckCircle2 } from "lucide-react";
import { apiFetch, isAbortError } from "@/lib/client-api";
import { useDashboardUser } from "@/components/DashboardAuthProvider";
import { formatDateTime } from "@/lib/format";
import { getIstDateKey, getIstTimeHHMM, istDateTimeToIso } from "@/lib/ist";
import { StatusBadge } from "@/components/StatusBadge";
import { ConfirmModal } from "@/components/ConfirmModal";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface AppointmentRow {
  id: string;
  department: string;
  scheduledAt: string;
  reason: string;
  status: "BOOKED" | "CONFIRMED" | "CHECKED_IN" | "COMPLETED" | "CANCELLED";
  patient: { id: string; uhid: string; fullName: string; phone?: string | null };
  doctor: { id: string; name: string; department: string };
  consultation: { id: string; diagnosis: string } | null;
}

interface PatientOption {
  id: string;
  uhid: string;
  fullName: string;
}

interface DoctorOption {
  id: string;
  name: string;
  department: string;
  active: boolean;
}

function AppointmentsContent() {
  const searchParams = useSearchParams();
  const initialPatientId = searchParams.get("patientId") || "";

  const { role } = useDashboardUser();
  const [appointments, setAppointments] = useState<AppointmentRow[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);

  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [patientId, setPatientId] = useState(initialPatientId);
  const [doctorId, setDoctorId] = useState("");
  const [department, setDepartment] = useState("");
  const [slotDate, setSlotDate] = useState(() => getIstDateKey());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [scheduledAt, setScheduledAt] = useState(() => {
    const d = new Date(Date.now() + 30 * 60 * 1000);
    d.setMinutes(Math.ceil(d.getMinutes() / 30) * 30, 0, 0);
    return `${getIstDateKey(d)}T${getIstTimeHHMM(d)}`;
  });
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const STANDARD_SLOTS = [
    "09:00",
    "09:30",
    "10:00",
    "10:30",
    "11:00",
    "11:30",
    "12:00",
    "14:00",
    "14:30",
    "15:00",
    "16:00",
    "17:00",
    "18:00",
    "19:00",
  ];

  const bookedTimesForDoctorDate = new Set(
    appointments
      .filter(
        (a) =>
          a.doctor.id === doctorId &&
          a.status !== "CANCELLED" &&
          getIstDateKey(new Date(a.scheduledAt)) === slotDate
      )
      .map((a) => getIstTimeHHMM(a.scheduledAt))
  );

  const [cancelTarget, setCancelTarget] = useState<AppointmentRow | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  useEffect(() => {
    apiFetch<{ patients: PatientOption[] }>("/api/patients?limit=100")
      .then((d) => setPatients(d.patients))
      .catch(() => {});

    apiFetch<{ doctors: DoctorOption[] }>("/api/doctors?active=true")
      .then((d) => {
        setDoctors(d.doctors);
        if (d.doctors.length > 0) {
          setDoctorId((prev) => prev || d.doctors[0].id);
          setDepartment((prev) => prev || d.doctors[0].department);
        }
      })
      .catch(() => {});
  }, []);

  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (statusFilter) params.set("status", statusFilter);

    apiFetch<{ appointments: AppointmentRow[] }>(
      `/api/appointments?${params.toString()}`,
      { signal: controller.signal }
    )
      .then((data) => {
        if (active) {
          setAppointments(data.appointments);
          setError(null);
        }
      })
      .catch((err) => {
        if (active && !isAbortError(err)) {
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
      controller.abort();
    };
  }, [statusFilter, refreshTick]);

  const reloadAppointments = useCallback(() => {
    setNowMs(Date.now());
    setRefreshTick((n) => n + 1);
  }, []);

  async function handleBook(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const hasTz = /[Zz]|[+-]\d{2}:\d{2}$/.test(scheduledAt);
      const isoString = hasTz
        ? new Date(scheduledAt).toISOString()
        : new Date(`${scheduledAt}:00+05:30`).toISOString();
      await apiFetch("/api/appointments", {
        method: "POST",
        body: JSON.stringify({
          patientId,
          doctorId,
          department,
          scheduledAt: isoString,
          reason,
        }),
      });
      setReason("");
      setSuccess("Appointment booked successfully.");
      reloadAppointments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not book appointment");
    } finally {
      setSubmitting(false);
    }
  }

  async function updateStatus(id: string, nextStatus: string) {
    setUpdatingStatus(true);
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/appointments/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      setSuccess(`Appointment status updated to ${nextStatus}.`);
      setCancelTarget(null);
      reloadAppointments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Status update failed");
      setCancelTarget(null);
    } finally {
      setUpdatingStatus(false);
    }
  }

  const canBook = role === "ADMIN" || role === "RECEPTION";
  const canConsult = role === "ADMIN" || role === "DOCTOR";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <CalendarClock className="h-6 w-6 text-teal-700" />
          <span>Appointments &amp; OPD Queue</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Book outpatient visits with automatic doctor/time-slot conflict prevention.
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
          className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {canBook && (
        <form
          onSubmit={handleBook}
          className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-5"
        >
          <div className="sm:col-span-2 lg:col-span-5">
            <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
              <Plus className="h-4 w-4 text-teal-700" />
              <span>Book OPD Appointment</span>
            </h2>
          </div>

          <div>
            <label
              htmlFor="appt-patient"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Patient *
            </label>
            <select
              id="appt-patient"
              required
              value={patientId}
              onChange={(e) => setPatientId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600"
            >
              <option value="">Select patient...</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.uhid} — {p.fullName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="appt-doctor"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Doctor *
            </label>
            <select
              id="appt-doctor"
              required
              value={doctorId}
              onChange={(e) => {
                const id = e.target.value;
                setDoctorId(id);
                const doc = doctors.find((d) => d.id === id);
                if (doc) setDepartment(doc.department);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600"
            >
              <option value="">Select doctor...</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.department})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="appt-department"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Department *
            </label>
            <input
              id="appt-department"
              required
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label
              htmlFor="appt-scheduled-at"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Date &amp; Time Slot (IST) *
            </label>
            <input
              id="appt-scheduled-at"
              type="datetime-local"
              required
              value={scheduledAt}
              onChange={(e) => {
                setScheduledAt(e.target.value);
                if (e.target.value.includes("T")) {
                  setSlotDate(e.target.value.split("T")[0]);
                }
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label
              htmlFor="appt-reason"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Reason *
            </label>
            <input
              id="appt-reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Fever & cough"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          {doctorId && (
            <div className="sm:col-span-2 lg:col-span-5 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="appt-slot-date"
                  className="text-xs font-medium text-slate-700"
                >
                  Quick 30-Min Slots for Selected Doctor ({slotDate} IST)
                </label>
                <input
                  id="appt-slot-date"
                  type="date"
                  value={slotDate}
                  onChange={(e) => setSlotDate(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {STANDARD_SLOTS.map((hhmm) => {
                  const taken = bookedTimesForDoctorDate.has(hhmm);
                  const selected = scheduledAt === `${slotDate}T${hhmm}`;
                  const slotPast =
                    new Date(istDateTimeToIso(slotDate, hhmm)).getTime() <
                    nowMs - 10 * 60 * 1000;
                  return (
                    <button
                      key={hhmm}
                      type="button"
                      disabled={taken || slotPast}
                      onClick={() => setScheduledAt(`${slotDate}T${hhmm}`)}
                      className={`rounded-md px-2.5 py-1 font-mono text-xs font-medium transition ${
                        taken
                          ? "cursor-not-allowed bg-red-100 text-red-800 line-through"
                          : slotPast
                            ? "cursor-not-allowed bg-slate-200 text-slate-600 line-through"
                            : selected
                              ? "bg-teal-700 text-white"
                              : "border border-slate-300 bg-white text-slate-700 hover:bg-teal-50"
                      }`}
                    >
                      {hhmm}
                      {taken ? " (Booked)" : ""}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="sm:col-span-2 lg:col-span-5">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-teal-700 px-5 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {submitting ? "Booking..." : "Book Appointment"}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {["", "BOOKED", "CONFIRMED", "CHECKED_IN", "COMPLETED", "CANCELLED"].map(
          (st) => (
            <button
              key={st || "ALL"}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                statusFilter === st
                  ? "bg-teal-700 text-white"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {st ? st.replace(/_/g, " ") : "All"}
            </button>
          )
        )}
      </div>

      {/* Appointments Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <SkeletonTable rows={5} label="Loading appointments..." />
        ) : appointments.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">
            No appointments found for this filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Patient</th>
                  <th scope="col" className="px-4 py-3 font-medium">Doctor / Dept</th>
                  <th scope="col" className="px-4 py-3 font-medium">Date &amp; Time</th>
                  <th scope="col" className="px-4 py-3 font-medium">Reason</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {appointments.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <Link
                        href={`/patients/${a.patient.id}`}
                        className="font-medium text-slate-900 hover:text-teal-700"
                      >
                        {a.patient.fullName}
                      </Link>
                      <p className="font-mono text-xs text-slate-500">
                        {a.patient.uhid}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-800">{a.doctor.name}</p>
                      <p className="text-xs text-slate-500">{a.department}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {formatDateTime(a.scheduledAt)}
                    </td>
                    <td className="px-4 py-3 max-w-xs text-xs text-slate-600">
                      {a.reason}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {a.status === "BOOKED" && canBook && (
                          <button
                            type="button"
                            onClick={() => void updateStatus(a.id, "CONFIRMED")}
                            className="rounded border border-indigo-300 bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                          >
                            Confirm
                          </button>
                        )}
                        {(a.status === "BOOKED" || a.status === "CONFIRMED") && (
                          <button
                            type="button"
                            onClick={() => void updateStatus(a.id, "CHECKED_IN")}
                            className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
                          >
                            Check-in
                          </button>
                        )}
                        {a.status !== "CANCELLED" && canConsult && (
                          <Link
                            href={`/consultations?appointmentId=${a.id}`}
                            className="rounded border border-teal-300 bg-teal-50 px-2 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                          >
                            {a.consultation ? "View Consultation" : "Consult"}
                          </Link>
                        )}
                        {a.status !== "COMPLETED" && a.status !== "CANCELLED" && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(a)}
                            className="rounded border border-red-200 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(cancelTarget)}
        title="Cancel Appointment?"
        description={`Cancel appointment for ${cancelTarget?.patient.fullName} with ${cancelTarget?.doctor.name}? The slot will become available for booking again.`}
        confirmLabel="Cancel Appointment"
        danger
        loading={updatingStatus}
        onConfirm={() => {
          if (cancelTarget) void updateStatus(cancelTarget.id, "CANCELLED");
        }}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}

export default function AppointmentsPage() {
  return (
    <Suspense fallback={<SkeletonTable rows={5} label="Loading appointments..." />}>
      <AppointmentsContent />
    </Suspense>
  );
}
