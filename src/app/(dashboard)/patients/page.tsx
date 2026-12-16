"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Users, Plus, Search, AlertCircle, CheckCircle2 } from "lucide-react";
import { apiFetch, isAbortError } from "@/lib/client-api";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { useDashboardUser } from "@/components/DashboardAuthProvider";
import { formatDateOnly } from "@/lib/format";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface PatientRow {
  id: string;
  uhid: string;
  fullName: string;
  ageYears: number;
  gender: "MALE" | "FEMALE" | "OTHER";
  phone?: string;
  address?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  createdAt: string;
}

export default function PatientsPage() {
  const { role } = useDashboardUser();
  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 250);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [fullName, setFullName] = useState("");
  const [ageYears, setAgeYears] = useState("30");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [gender, setGender] = useState<"MALE" | "FEMALE" | "OTHER">("MALE");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [emergencyContactName, setEmergencyContactName] = useState("");
  const [emergencyContactPhone, setEmergencyContactPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (debouncedQ.trim()) params.set("q", debouncedQ.trim());
    params.set("limit", "50");

    apiFetch<{ patients: PatientRow[] }>(`/api/patients?${params.toString()}`, {
      signal: controller.signal,
    })
      .then((data) => {
        if (active) {
          setPatients(data.patients);
          setError(null);
        }
      })
      .catch((err) => {
        if (active && !isAbortError(err)) {
          setError(err instanceof Error ? err.message : "Failed to load patients");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [debouncedQ, refreshTick]);

  const reloadPatients = useCallback(() => setRefreshTick((n) => n + 1), []);

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await apiFetch<{ patient: PatientRow }>("/api/patients", {
        method: "POST",
        body: JSON.stringify({
          fullName,
          ageYears: Number(ageYears),
          dateOfBirth: dateOfBirth || null,
          gender,
          phone,
          address,
          emergencyContactName,
          emergencyContactPhone,
        }),
      });
      setSuccess(`Patient registered with UHID ${res.patient.uhid}.`);
      setFullName("");
      setDateOfBirth("");
      setPhone("");
      setAddress("");
      setEmergencyContactName("");
      setEmergencyContactPhone("");
      setShowForm(false);
      reloadPatients();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register patient");
    } finally {
      setSubmitting(false);
    }
  }

  const canWrite = role === "ADMIN" || role === "RECEPTION";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
            <Users className="h-6 w-6 text-teal-700" />
            <span>Patient Registration &amp; Directory</span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Search patients by UHID, name, or phone, or register a new synthetic patient record.
          </p>
        </div>

        {canWrite && (
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            <span>{showForm ? "Close Form" : "Register Patient"}</span>
          </button>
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

      {showForm && canWrite && (
        <form
          onSubmit={handleRegister}
          className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-3"
        >
          <div className="sm:col-span-2 lg:col-span-3">
            <h2 className="text-base font-semibold text-slate-900">
              New Patient Registration (Auto-Generates Unique UHID)
            </h2>
          </div>

          <div>
            <label
              htmlFor="patient-full-name"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Full Name *
            </label>
            <input
              id="patient-full-name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Aarav Verma"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="patient-age"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Age (Years) *
              </label>
              <input
                id="patient-age"
                type="number"
                min={0}
                max={130}
                required
                value={ageYears}
                onChange={(e) => setAgeYears(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label
                htmlFor="patient-gender"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Gender *
              </label>
              <select
                id="patient-gender"
                value={gender}
                onChange={(e) =>
                  setGender(e.target.value as "MALE" | "FEMALE" | "OTHER")
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600"
              >
                <option value="MALE">Male</option>
                <option value="FEMALE">Female</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="patient-dob"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Date of Birth (Optional)
            </label>
            <input
              id="patient-dob"
              type="date"
              value={dateOfBirth}
              onChange={(e) => setDateOfBirth(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label
              htmlFor="patient-phone"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Phone Number *
            </label>
            <input
              id="patient-phone"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91-98765-43210"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="patient-address"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Address *
            </label>
            <input
              id="patient-address"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="House/Street, City, State"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label
              htmlFor="patient-emergency-name"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Emergency Contact Name *
            </label>
            <input
              id="patient-emergency-name"
              required
              value={emergencyContactName}
              onChange={(e) => setEmergencyContactName(e.target.value)}
              placeholder="Relative / Guardian"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label
              htmlFor="patient-emergency-phone"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Emergency Contact Phone *
            </label>
            <input
              id="patient-emergency-phone"
              required
              value={emergencyContactPhone}
              onChange={(e) => setEmergencyContactPhone(e.target.value)}
              placeholder="+91-98765-00000"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {submitting ? "Registering..." : "Save & Generate UHID"}
            </button>
          </div>
        </form>
      )}

      {/* Search */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            aria-label="Search patients by UHID, full name, or phone"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by UHID (HIMS-...), full name, or phone..."
            className="w-full rounded-lg border border-slate-300 py-2 pr-3 pl-9 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
          />
        </div>
      </div>

      {/* Patient Table */}
      <div role="status" aria-live="polite" className="sr-only">
        {loading
          ? "Loading patients..."
          : `Showing ${patients.length} patient record${patients.length === 1 ? "" : "s"}.`}
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <SkeletonTable rows={5} label="Loading patient records..." />
        ) : patients.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-slate-600">
              No patients match your search.
            </p>
            {canWrite && !showForm && (
              <button
                type="button"
                onClick={() => setShowForm(true)}
                className="mt-3 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
              >
                Register First Patient
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">UHID</th>
                  <th scope="col" className="px-4 py-3 font-medium">Patient Name</th>
                  <th scope="col" className="px-4 py-3 font-medium">Age / Gender</th>
                  <th scope="col" className="px-4 py-3 font-medium">Phone &amp; Emergency</th>
                  <th scope="col" className="px-4 py-3 font-medium">Registered</th>
                  <th scope="col" className="px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {patients.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-teal-800">
                      <Link href={`/patients/${p.id}`} className="hover:underline">
                        {p.uhid}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/patients/${p.id}`}
                        className="font-medium text-slate-900 hover:text-teal-700"
                      >
                        {p.fullName}
                      </Link>
                      <p className="truncate max-w-xs text-xs text-slate-500">
                        {p.address ?? "Clinical scope"}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {p.ageYears} yrs • {p.gender}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <p className="font-medium text-slate-800">
                        {p.phone ?? "Restricted to Front Desk"}
                      </p>
                      {p.emergencyContactName && (
                        <p>
                          Emerg: {p.emergencyContactName} ({p.emergencyContactPhone})
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDateOnly(p.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <Link
                          href={`/patients/${p.id}`}
                          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Profile
                        </Link>
                        {canWrite && (
                          <>
                            <Link
                              href={`/appointments?patientId=${p.id}`}
                              className="rounded border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                            >
                              Book OPD
                            </Link>
                            <Link
                              href={`/admissions?patientId=${p.id}`}
                              className="rounded border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100"
                            >
                              Admit IPD
                            </Link>
                          </>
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
    </div>
  );
}
