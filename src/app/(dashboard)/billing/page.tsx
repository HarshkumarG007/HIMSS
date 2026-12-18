"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ReceiptIndianRupee, Plus, Search, AlertCircle } from "lucide-react";
import { apiFetch, isAbortError } from "@/lib/client-api";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { formatDateTime, formatInr } from "@/lib/format";
import { StatusBadge } from "@/components/StatusBadge";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface BillRow {
  id: string;
  billNumber: string;
  grandTotalPaise: number;
  amountPaidPaise: number;
  balancePaise: number;
  paymentStatus: string;
  createdAt: string;
  patient: { id: string; uhid: string; fullName: string };
  admission: {
    id: string;
    status: string;
    bed: { bedNumber: string };
  } | null;
}

interface PatientOption {
  id: string;
  uhid: string;
  fullName: string;
}

interface AdmissionOption {
  id: string;
  patientId?: string;
  patient: { id: string; uhid: string; fullName: string };
  bed: { bedNumber: string; dailyRatePaise: number; ward: { name: string } };
  bill: { id: string } | null;
}

function BillingListContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initPatientId = searchParams.get("patientId") || "";
  const initAdmissionId = searchParams.get("admissionId") || "";

  const [bills, setBills] = useState<BillRow[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [admissions, setAdmissions] = useState<AdmissionOption[]>([]);

  const [statusFilter, setStatusFilter] = useState("");
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 250);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [patientId, setPatientId] = useState(initPatientId);
  const [admissionId, setAdmissionId] = useState(initAdmissionId);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    apiFetch<{ patients: PatientOption[] }>("/api/patients?limit=100")
      .then((d) => setPatients(d.patients))
      .catch(() => {});

    apiFetch<{ admissions: AdmissionOption[] }>("/api/admissions")
      .then((d) => {
        setAdmissions(d.admissions);
        if (initAdmissionId) {
          const matched = d.admissions.find((a) => a.id === initAdmissionId);
          if (matched) setPatientId(matched.patient.id);
        }
      })
      .catch(() => {});
  }, [initAdmissionId]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (statusFilter) params.set("paymentStatus", statusFilter);
    if (debouncedQ.trim()) params.set("q", debouncedQ.trim());

    apiFetch<{ bills: BillRow[] }>(`/api/bills?${params.toString()}`, {
      signal: controller.signal,
    })
      .then((data) => {
        if (active) {
          setBills(data.bills);
          setError(null);
        }
      })
      .catch((err) => {
        if (active && !isAbortError(err)) {
          setError(err instanceof Error ? err.message : "Failed to load bills");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [statusFilter, debouncedQ]);

  async function handleCreateBill(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const matchedAdm = admissions.find((a) => a.id === admissionId);
      const initialItems = matchedAdm
        ? [
            {
              category: "ROOM_BED" as const,
              description: `${matchedAdm.bed.ward.name} - Bed ${matchedAdm.bed.bedNumber} (1 day)`,
              quantity: 1,
              unitPricePaise: matchedAdm.bed.dailyRatePaise,
            },
          ]
        : [];

      const res = await apiFetch<{ bill: { id: string } }>("/api/bills", {
        method: "POST",
        body: JSON.stringify({
          patientId,
          admissionId: admissionId || null,
          items: initialItems,
        }),
      });
      router.push(`/billing/${res.bill.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create bill");
      setCreating(false);
    }
  }

  const unbilledAdmissions = admissions.filter(
    (a) => !a.bill && (!patientId || a.patient.id === patientId)
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <ReceiptIndianRupee className="h-6 w-6 text-teal-700" />
          <span>Billing &amp; Payment Management</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Generate itemized bills (integer paise), track partial/full payments, and monitor outstanding balances.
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

      {/* Create Bill Card */}
      <form
        onSubmit={handleCreateBill}
        className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-3"
      >
        <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900 sm:col-span-3">
          <Plus className="h-4 w-4 text-teal-700" />
          <span>Create New Itemized Bill</span>
        </h2>

        <div>
          <label
            htmlFor="bill-patient"
            className="mb-1 block text-xs font-medium text-slate-700"
          >
            Patient *
          </label>
          <select
            id="bill-patient"
            required
            value={patientId}
            onChange={(e) => {
              setPatientId(e.target.value);
              setAdmissionId("");
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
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
            htmlFor="bill-admission"
            className="mb-1 block text-xs font-medium text-slate-700"
          >
            Link IPD Admission (Optional — Auto-adds Bed Charge)
          </label>
          <select
            id="bill-admission"
            value={admissionId}
            onChange={(e) => {
              const id = e.target.value;
              setAdmissionId(id);
              const adm = admissions.find((a) => a.id === id);
              if (adm) setPatientId(adm.patient.id);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">OPD / Standalone Bill</option>
            {unbilledAdmissions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.patient.uhid} — Bed {a.bed.bedNumber} ({a.bed.ward.name})
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-end">
          <button
            type="submit"
            disabled={creating}
            className="w-full rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {creating ? "Creating..." : "Create Bill & Add Items"}
          </button>
        </div>
      </form>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {["", "NO_CHARGE", "UNPAID", "PARTIALLY_PAID", "PAID"].map((st) => (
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
              {st ? st.replace(/_/g, " ") : "All Bills"}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            aria-label="Search bills by bill number, UHID, or patient"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search bill #, UHID, or patient..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm outline-none focus:border-teal-600"
          />
        </div>
      </div>

      {/* Bills Table */}
      <div role="status" aria-live="polite" className="sr-only">
        {loading
          ? "Loading bills..."
          : `Showing ${bills.length} bill${bills.length === 1 ? "" : "s"}.`}
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <SkeletonTable rows={5} label="Loading bills..." />
        ) : bills.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">
            No bills match the selected filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Bill #</th>
                  <th scope="col" className="px-4 py-3 font-medium">Patient</th>
                  <th scope="col" className="px-4 py-3 font-medium">Grand Total</th>
                  <th scope="col" className="px-4 py-3 font-medium">Paid</th>
                  <th scope="col" className="px-4 py-3 font-medium">Outstanding</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {bills.map((bill) => (
                  <tr key={bill.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <Link
                        href={`/billing/${bill.id}`}
                        className="font-mono font-semibold text-teal-800 hover:underline"
                      >
                        {bill.billNumber}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {formatDateTime(bill.createdAt)}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/patients/${bill.patient.id}`}
                        className="font-medium text-slate-900 hover:text-teal-700"
                      >
                        {bill.patient.fullName}
                      </Link>
                      <p className="font-mono text-xs text-slate-500">
                        {bill.patient.uhid}
                        {bill.admission ? ` • Bed ${bill.admission.bed.bedNumber}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3 tabular-nums font-medium text-slate-900">
                      {formatInr(bill.grandTotalPaise)}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-emerald-700">
                      {formatInr(bill.amountPaidPaise)}
                    </td>
                    <td className="px-4 py-3 tabular-nums font-semibold text-slate-900">
                      {formatInr(bill.balancePaise)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={bill.paymentStatus} />
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/billing/${bill.id}`}
                        className="rounded border border-teal-300 bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                      >
                        Manage / Pay
                      </Link>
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

export default function BillingPage() {
  return (
    <Suspense fallback={<SkeletonTable rows={5} label="Loading bills..." />}>
      <BillingListContent />
    </Suspense>
  );
}
