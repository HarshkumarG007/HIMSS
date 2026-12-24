"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Search, FileBarChart2, AlertCircle } from "lucide-react";
import { apiFetch, isAbortError } from "@/lib/client-api";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { formatDateTime, formatInr } from "@/lib/format";
import { StatusBadge } from "@/components/StatusBadge";
import { SkeletonTable } from "@/components/LoadingSkeleton";
import { OperationsIntelligencePanel } from "@/components/OperationsIntelligencePanel";

interface ReportRow {
  id: string;
  admissionAt: string;
  department: string;
  status: string;
  patient: { id: string; uhid: string; fullName: string; phone: string };
  attendingDoctor: { id: string; name: string; department: string };
  bed: { bedNumber: string; ward: { name: string } };
  bill: {
    id: string;
    billNumber: string;
    grandTotalPaise: number;
    amountPaidPaise: number;
    balancePaise: number;
    paymentStatus: string;
  } | null;
  discharge: {
    id: string;
    dischargeAt: string;
    adminOverrideUsed: boolean;
  } | null;
}

export default function ReportsPage() {
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 250);
  const [admissionStatus, setAdmissionStatus] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (debouncedQ.trim()) params.set("q", debouncedQ.trim());
    if (admissionStatus) params.set("admissionStatus", admissionStatus);
    if (paymentStatus) params.set("paymentStatus", paymentStatus);

    apiFetch<{ rows: ReportRow[] }>(
      `/api/reports/overview?${params.toString()}`,
      { signal: controller.signal }
    )
      .then((data) => {
        if (active) {
          setRows(data.rows);
          setError(null);
        }
      })
      .catch((err) => {
        if (active && !isAbortError(err)) {
          setError(err instanceof Error ? err.message : "Failed to load report");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [debouncedQ, admissionStatus, paymentStatus]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
            <FileBarChart2 className="h-6 w-6 text-teal-700" />
            <span>Admissions &amp; Billing Operational Report</span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Search and filter inpatient admissions, bed usage, billing totals, and discharge status.
          </p>
        </div>
      </div>

      {/* Operations Intelligence Aggregates */}
      <OperationsIntelligencePanel />

      {/* Filters */}
      <div role="status" aria-live="polite" className="sr-only">
        {loading
          ? "Loading operations report..."
          : `Showing ${rows.length} report record${rows.length === 1 ? "" : "s"}.`}
      </div>
      <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-4">
        <div className="relative sm:col-span-2">
          <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            aria-label="Search report by UHID, patient, doctor, bed, or bill number"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search UHID, patient, doctor, bed, or bill #..."
            className="w-full rounded-lg border border-slate-300 py-2 pr-3 pl-9 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
          />
        </div>

        <select
          aria-label="Filter by admission status"
          value={admissionStatus}
          onChange={(e) => setAdmissionStatus(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600"
        >
          <option value="">All Admission Statuses</option>
          <option value="ADMITTED">Admitted (Active)</option>
          <option value="DISCHARGED">Discharged</option>
        </select>

        <select
          aria-label="Filter by payment status"
          value={paymentStatus}
          onChange={(e) => setPaymentStatus(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600"
        >
          <option value="">All Payment Statuses</option>
          <option value="NO_CHARGE">No Charge (Empty / ₹0)</option>
          <option value="UNPAID">Unpaid</option>
          <option value="PARTIALLY_PAID">Partially Paid</option>
          <option value="PAID">Paid</option>
        </select>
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

      {/* Results Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <SkeletonTable rows={5} label="Loading report records..." />
        ) : rows.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">
            No admission/billing records match the selected filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Patient</th>
                  <th scope="col" className="px-4 py-3 font-medium">Bed / Ward</th>
                  <th scope="col" className="px-4 py-3 font-medium">Admission</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 font-medium">Bill &amp; Balance</th>
                  <th scope="col" className="px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <Link
                        href={`/patients/${row.patient.id}`}
                        className="font-medium text-slate-900 hover:text-teal-700"
                      >
                        {row.patient.fullName}
                      </Link>
                      <p className="font-mono text-xs text-slate-500">
                        {row.patient.uhid}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono font-medium text-slate-800">
                        {row.bed.bedNumber}
                      </span>
                      <p className="text-xs text-slate-500">
                        {row.bed.ward.name}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatDateTime(row.admissionAt)}
                      <p className="text-slate-500">
                        {row.attendingDoctor.name}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={row.status} />
                      {row.discharge?.adminOverrideUsed && (
                        <p className="mt-1 text-[11px] font-medium text-amber-700">
                          Admin Dues Override
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {row.bill ? (
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs text-slate-700">
                              {row.bill.billNumber}
                            </span>
                            <StatusBadge status={row.bill.paymentStatus} />
                          </div>
                          <p className="mt-1 text-xs tabular-nums text-slate-600">
                            Total {formatInr(row.bill.grandTotalPaise)} • Due{" "}
                            <span className="font-semibold text-slate-900">
                              {formatInr(row.bill.balancePaise)}
                            </span>
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">
                          No bill generated
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <Link
                          href={`/patients/${row.patient.id}`}
                          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Profile
                        </Link>
                        {row.bill ? (
                          <Link
                            href={`/billing/${row.bill.id}`}
                            className="rounded border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                          >
                            Bill
                          </Link>
                        ) : (
                          <Link
                            href={`/billing?patientId=${row.patient.id}&admissionId=${row.id}`}
                            className="rounded border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                          >
                            + Bill
                          </Link>
                        )}
                        {row.status === "ADMITTED" && (
                          <Link
                            href={`/discharges?admissionId=${row.id}`}
                            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Discharge
                          </Link>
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
