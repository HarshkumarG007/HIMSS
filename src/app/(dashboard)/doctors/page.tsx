"use client";

import { useCallback, useEffect, useState } from "react";
import { Stethoscope, Plus, AlertCircle, CheckCircle2 } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { formatInr } from "@/lib/format";
import { rupeesToPaise } from "@/lib/money";
import { StatusBadge } from "@/components/StatusBadge";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface DoctorRecord {
  id: string;
  userId: string | null;
  name: string;
  department: string;
  speciality: string;
  phone: string;
  email: string;
  availability: string;
  consultationFeePaise: number;
  active: boolean;
}

export default function DoctorsPage() {
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [department, setDepartment] = useState("General Medicine");
  const [speciality, setSpeciality] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [availability, setAvailability] = useState("Mon-Sat 09:00-17:00");
  const [feeRupees, setFeeRupees] = useState("500");
  const [submitting, setSubmitting] = useState(false);

  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    apiFetch<{ doctors: DoctorRecord[] }>("/api/doctors")
      .then((data) => {
        if (active) setDoctors(data.doctors);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load doctors");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshTick]);

  const reloadDoctors = useCallback(() => setRefreshTick((n) => n + 1), []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      await apiFetch("/api/doctors", {
        method: "POST",
        body: JSON.stringify({
          name,
          department,
          speciality,
          phone,
          email,
          availability,
          consultationFeePaise: rupeesToPaise(feeRupees.trim() || "0"),
          active: true,
        }),
      });
      setName("");
      setSpeciality("");
      setPhone("");
      setEmail("");
      setSuccess("Doctor profile added.");
      reloadDoctors();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create doctor");
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleDoctorActive(doc: DoctorRecord) {
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/doctors/${doc.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !doc.active }),
      });
      setSuccess(`Updated status for ${doc.name}.`);
      reloadDoctors();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update doctor");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <Stethoscope className="h-6 w-6 text-teal-700" />
          <span>Doctor Profiles</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage clinical departments, specialities, schedules, and consultation fees.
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

      <div className="grid gap-6 lg:grid-cols-3">
        <form
          onSubmit={handleCreate}
          className="space-y-3.5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-1"
        >
          <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
            <Plus className="h-4 w-4 text-teal-700" />
            <span>Add Doctor Profile</span>
          </h2>

          <div>
            <label
              htmlFor="doctor-name"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Doctor Name
            </label>
            <input
              id="doctor-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Dr. Kavya Menon"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="doctor-department"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Department
              </label>
              <input
                id="doctor-department"
                required
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label
                htmlFor="doctor-fee"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Fee (INR)
              </label>
              <input
                id="doctor-fee"
                type="number"
                min={0}
                required
                value={feeRupees}
                onChange={(e) => setFeeRupees(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="doctor-speciality"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Speciality
            </label>
            <input
              id="doctor-speciality"
              required
              value={speciality}
              onChange={(e) => setSpeciality(e.target.value)}
              placeholder="e.g. Endocrinology"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="doctor-phone"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Phone
              </label>
              <input
                id="doctor-phone"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91-98100-11009"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label
                htmlFor="doctor-email"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Email
              </label>
              <input
                id="doctor-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="doctor@hims.demo"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="doctor-availability"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Availability
            </label>
            <input
              id="doctor-availability"
              required
              value={availability}
              onChange={(e) => setAvailability(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {submitting ? "Saving..." : "Save Doctor"}
          </button>
        </form>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:col-span-2">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">
              Medical Staff Directory
            </h2>
          </div>

          {loading ? (
            <SkeletonTable rows={4} label="Loading doctors..." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">Doctor</th>
                    <th scope="col" className="px-4 py-3 font-medium">Dept / Availability</th>
                    <th scope="col" className="px-4 py-3 font-medium">Fee</th>
                    <th scope="col" className="px-4 py-3 font-medium">Status</th>
                    <th scope="col" className="px-4 py-3 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {doctors.map((doc) => (
                    <tr key={doc.id}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{doc.name}</p>
                        <p className="text-xs text-slate-500">{doc.speciality}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-slate-800">{doc.department}</p>
                        <p className="text-xs text-slate-500">{doc.availability}</p>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-800">
                        {formatInr(doc.consultationFeePaise)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={doc.active ? "ACTIVE" : "INACTIVE"} />
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => void toggleDoctorActive(doc)}
                          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {doc.active ? "Deactivate" : "Activate"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
