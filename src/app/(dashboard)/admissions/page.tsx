"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Hospital, Plus, Search, AlertCircle, CheckCircle2 } from "lucide-react";
import { apiFetch, isAbortError } from "@/lib/client-api";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { useDashboardUser } from "@/components/DashboardAuthProvider";
import { formatDateTime, formatInr } from "@/lib/format";
import { StatusBadge } from "@/components/StatusBadge";
import { BedPickerBoard } from "@/components/BedPickerBoard";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface AdmissionRow {
  id: string;
  department: string;
  admissionAt: string;
  reason: string;
  status: "ADMITTED" | "DISCHARGED";
  patient: { id: string; uhid: string; fullName: string; phone?: string };
  attendingDoctor: { id: string; name: string; department: string };
  bed: {
    id: string;
    bedNumber: string;
    dailyRatePaise: number;
    ward: { name: string };
  };
  bill: {
    id: string;
    billNumber: string;
    balancePaise: number;
    paymentStatus: string;
  } | null;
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
}

interface WardWithBeds {
  id: string;
  name: string;
  beds: Array<{
    id: string;
    bedNumber: string;
    roomNumber: string;
    type: string;
    status: string;
    dailyRatePaise: number;
    admissions?: Array<{
      id: string;
      patient: { id: string; uhid: string; fullName: string };
    }>;
  }>;
}

function AdmissionsContent() {
  const searchParams = useSearchParams();
  const initialPatientId = searchParams.get("patientId") || "";

  const { role } = useDashboardUser();
  const [admissions, setAdmissions] = useState<AdmissionRow[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [wards, setWards] = useState<WardWithBeds[]>([]);

  const [statusFilter, setStatusFilter] = useState("");
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 250);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [patientId, setPatientId] = useState(initialPatientId);
  const [attendingDoctorId, setAttendingDoctorId] = useState("");
  const [department, setDepartment] = useState("");
  const [bedId, setBedId] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;

    Promise.all([
      apiFetch<{ patients: PatientOption[] }>("/api/patients?limit=100"),
      apiFetch<{ doctors: DoctorOption[] }>("/api/doctors?active=true"),
      apiFetch<{ wards: WardWithBeds[] }>("/api/wards"),
    ])
      .then(([pData, dData, wData]) => {
        if (!active) return;
        setPatients(pData.patients);
        setDoctors(dData.doctors);
        setWards(wData.wards);

        if (dData.doctors.length > 0) {
          setAttendingDoctorId((prev) => prev || dData.doctors[0].id);
          setDepartment((prev) => prev || dData.doctors[0].department);
        }

        const firstAvailable = wData.wards
          .flatMap((w) => w.beds)
          .find((b) => b.status === "AVAILABLE");
        setBedId(firstAvailable?.id || "");
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [refreshTick]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (statusFilter) params.set("status", statusFilter);
    if (debouncedQ.trim()) params.set("q", debouncedQ.trim());

    apiFetch<{ admissions: AdmissionRow[] }>(
      `/api/admissions?${params.toString()}`,
      { signal: controller.signal }
    )
      .then((data) => {
        if (active) {
          setAdmissions(data.admissions);
          setError(null);
        }
      })
      .catch((err) => {
        if (active && !isAbortError(err)) {
          setError(err instanceof Error ? err.message : "Failed to load admissions");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [statusFilter, debouncedQ, refreshTick]);

  const reloadAll = useCallback(() => setRefreshTick((n) => n + 1), []);

  async function handleAdmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await apiFetch<{ admission: AdmissionRow }>("/api/admissions", {
        method: "POST",
        body: JSON.stringify({
          patientId,
          attendingDoctorId,
          bedId,
          department,
          reason,
        }),
      });
      setReason("");
      setSuccess(
        res.admission.bill
          ? `Patient admitted, allocated bed ${res.admission.bed.bedNumber} (OCCUPIED), and bill ${res.admission.bill.billNumber} created.`
          : `Patient admitted and allocated bed ${res.admission.bed.bedNumber} (status set to OCCUPIED).`
      );
      reloadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Admission failed");
    } finally {
      setSubmitting(false);
    }
  }

  const availableBeds = wards.flatMap((w) =>
    w.beds
      .filter((b) => b.status === "AVAILABLE")
      .map((b) => ({ ...b, wardName: w.name }))
  );

  const canAdmit = role === "ADMIN" || role === "RECEPTION";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <Hospital className="h-6 w-6 text-teal-700" />
          <span>IPD Admissions &amp; Bed Allocation</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Admit patients with transaction-safe allocation of available beds only.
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

      {canAdmit && (
        <form
          onSubmit={handleAdmit}
          className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-5"
        >
          <div className="sm:col-span-2 lg:col-span-5">
            <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
              <Plus className="h-4 w-4 text-teal-700" />
              <span>New IPD Admission &amp; Bed Assignment</span>
            </h2>
          </div>

          <div>
            <label
              htmlFor="admit-patient"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Patient *
            </label>
            <select
              id="admit-patient"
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
              htmlFor="admit-doctor"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Attending Doctor *
            </label>
            <select
              id="admit-doctor"
              required
              value={attendingDoctorId}
              onChange={(e) => {
                const id = e.target.value;
                setAttendingDoctorId(id);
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
              htmlFor="admit-department"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Department *
            </label>
            <input
              id="admit-department"
              required
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label
              htmlFor="admit-reason"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Admission Reason *
            </label>
            <input
              id="admit-reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Inpatient monitoring"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div
            role="group"
            aria-labelledby="admit-bed-picker-label"
            className="sm:col-span-2 lg:col-span-5"
          >
            <span
              id="admit-bed-picker-label"
              className="mb-1.5 block text-xs font-medium text-slate-700"
            >
              Bed Selection (Visual Bed Board — Occupied &amp; Unavailable Beds Blocked) *
            </span>
            <BedPickerBoard
              wards={wards}
              selectedBedId={bedId}
              onSelectBed={setBedId}
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-5">
            <button
              type="submit"
              disabled={submitting || availableBeds.length === 0 || !bedId}
              className="rounded-lg bg-teal-700 px-5 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {submitting ? "Admitting..." : "Admit Patient & Allocate Bed"}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {["", "ADMITTED", "DISCHARGED"].map((st) => (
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
              {st || "All Admissions"}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            aria-label="Search admissions by UHID, patient, or bed number"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search UHID, patient, or bed #..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm outline-none focus:border-teal-600"
          />
        </div>
      </div>

      {/* Admissions Table */}
      <div role="status" aria-live="polite" className="sr-only">
        {loading
          ? "Loading admissions..."
          : `Showing ${admissions.length} admission record${admissions.length === 1 ? "" : "s"}.`}
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-4">
            <SkeletonTable rows={4} label="Loading admissions..." />
          </div>
        ) : admissions.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">
            No admissions found.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Patient</th>
                  <th scope="col" className="px-4 py-3 font-medium">Bed / Ward</th>
                  <th scope="col" className="px-4 py-3 font-medium">Doctor &amp; Reason</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 font-medium">Bill</th>
                  <th scope="col" className="px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {admissions.map((adm) => (
                  <tr key={adm.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <Link
                        href={`/patients/${adm.patient.id}`}
                        className="font-medium text-slate-900 hover:text-teal-700"
                      >
                        {adm.patient.fullName}
                      </Link>
                      <p className="font-mono text-xs text-slate-500">
                        {adm.patient.uhid}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono font-semibold text-slate-900">
                        {adm.bed.bedNumber}
                      </span>
                      <p className="text-xs text-slate-500">
                        {adm.bed.ward.name}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <p className="font-medium text-slate-800">
                        {adm.attendingDoctor.name} ({adm.department})
                      </p>
                      <p className="text-slate-500">
                        {formatDateTime(adm.admissionAt)} — {adm.reason}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={adm.status} />
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {role === "DOCTOR" ? (
                        <span className="text-slate-400">Restricted</span>
                      ) : adm.bill ? (
                        <div>
                          <StatusBadge status={adm.bill.paymentStatus} />
                          <p className="mt-1 tabular-nums text-slate-600">
                            Due: {formatInr(adm.bill.balancePaise)}
                          </p>
                        </div>
                      ) : (
                        <span className="text-slate-400">Not created</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {canAdmit && (
                        <div className="flex flex-wrap gap-1.5">
                          {adm.bill ? (
                            <Link
                              href={`/billing/${adm.bill.id}`}
                              className="rounded border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                            >
                              Open Bill
                            </Link>
                          ) : (
                            <Link
                              href={`/billing?patientId=${adm.patient.id}&admissionId=${adm.id}`}
                              className="rounded border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                            >
                              + Create Bill
                            </Link>
                          )}
                          {adm.status === "ADMITTED" && (
                            <Link
                              href={`/discharges?admissionId=${adm.id}`}
                              className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Discharge
                            </Link>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AdmissionsPage() {
  return (
    <Suspense fallback={<SkeletonTable rows={5} label="Loading admissions..." />}>
      <AdmissionsContent />
    </Suspense>
  );
}
