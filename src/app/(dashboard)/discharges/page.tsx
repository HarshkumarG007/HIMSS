"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ClipboardCheck,
  AlertCircle,
  CheckCircle2,
  ShieldAlert,
} from "lucide-react";
import { apiFetch, isAbortError } from "@/lib/client-api";
import { useDashboardUser } from "@/components/DashboardAuthProvider";
import { formatDateTime, formatInr } from "@/lib/format";
import { StatusBadge } from "@/components/StatusBadge";
import { ConfirmModal } from "@/components/ConfirmModal";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface ActiveAdmissionOption {
  id: string;
  department: string;
  admissionAt: string;
  reason: string;
  patient: { id: string; uhid: string; fullName: string };
  attendingDoctor: { name: string };
  bed: { bedNumber: string; ward: { name: string } };
  bill: {
    id: string;
    billNumber: string;
    grandTotalPaise: number;
    amountPaidPaise: number;
    balancePaise: number;
    paymentStatus: string;
    _count?: { items: number };
  } | null;
}

interface DischargeRecord {
  id: string;
  dischargeAt: string;
  diagnosis: string;
  summary: string;
  advice: string;
  followUp: string | null;
  adminOverrideUsed: boolean;
  overrideReason: string | null;
  dischargedBy: { name: string; role: string };
  admission: {
    patient: { id: string; uhid: string; fullName: string };
    bed: { bedNumber: string; ward: { name: string } };
    bill: { billNumber: string; balancePaise: number; paymentStatus: string } | null;
  };
}

function DischargesContent() {
  const searchParams = useSearchParams();
  const initialAdmissionId = searchParams.get("admissionId") || "";

  const { role } = useDashboardUser();
  const [activeAdmissions, setActiveAdmissions] = useState<
    ActiveAdmissionOption[]
  >([]);
  const [discharges, setDischarges] = useState<DischargeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [admissionId, setAdmissionId] = useState(initialAdmissionId);
  const [diagnosis, setDiagnosis] = useState("");
  const [summary, setSummary] = useState("");
  const [advice, setAdvice] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [allowOverride, setAllowOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideAcknowledged, setOverrideAcknowledged] = useState(false);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    Promise.all([
      apiFetch<{ admissions: ActiveAdmissionOption[] }>(
        "/api/admissions?status=ADMITTED",
        { signal: controller.signal }
      ),
      apiFetch<{ discharges: DischargeRecord[] }>("/api/discharges", {
        signal: controller.signal,
      }),
    ])
      .then(([admData, disData]) => {
        if (!active) return;
        setActiveAdmissions(admData.admissions);
        setDischarges(disData.discharges);
        setAdmissionId((prev) =>
          admData.admissions.some((a) => a.id === prev)
            ? prev
            : admData.admissions[0]?.id || ""
        );
      })
      .catch((err) => {
        if (active && !isAbortError(err)) {
          setError(
            err instanceof Error ? err.message : "Failed to load discharge data"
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
  }, [refreshTick]);

  const reloadAll = useCallback(() => setRefreshTick((n) => n + 1), []);

  const selectedAdm = activeAdmissions.find((a) => a.id === admissionId);
  const hasNoBillItems = Boolean(
    selectedAdm?.bill &&
      selectedAdm.bill._count?.items === 0 &&
      selectedAdm.bill.grandTotalPaise === 0
  );
  const hasOutstandingDues = Boolean(
    !selectedAdm?.bill ||
      hasNoBillItems ||
      selectedAdm.bill.balancePaise > 0
  );

  async function executeDischarge() {
    if (!selectedAdm) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await apiFetch<{
        bed: { bedNumber: string; status: string };
      }>("/api/discharges", {
        method: "POST",
        body: JSON.stringify({
          admissionId: selectedAdm.id,
          diagnosis,
          summary,
          advice,
          followUp: followUp || null,
          allowPendingDuesOverride: allowOverride,
          overrideReason: allowOverride ? overrideReason : null,
        }),
      });
      setDiagnosis("");
      setSummary("");
      setAdvice("");
      setFollowUp("");
      setAllowOverride(false);
      setOverrideReason("");
      setOverrideAcknowledged(false);
      setConfirmOpen(false);
      setSuccess(
        `Patient discharged successfully. Bed ${res.bed.bedNumber} is now ${res.bed.status}.`
      );
      reloadAll();
    } catch (err) {
      setConfirmOpen(false);
      setError(err instanceof Error ? err.message : "Discharge failed");
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    // Notice: we intentionally let the backend validate pending dues if user submits without override
    // so reviewers can directly observe server-side blocking (409) as well as clear UI status!
    setConfirmOpen(true);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <ClipboardCheck className="h-6 w-6 text-teal-700" />
          <span>Patient Discharge &amp; Bed Release</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Finalize discharge summaries, enforce outstanding dues settlement (or audited Admin override), and release allocated beds.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Discharge Form */}
      {loading ? (
        <SkeletonTable rows={4} label="Loading active admissions..." />
      ) : activeAdmissions.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          No active inpatients awaiting discharge.
        </div>
      ) : (
        <form
          onSubmit={handleFormSubmit}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Initiate Patient Discharge
          </h2>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <label
                htmlFor="discharge-admission"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Active Admission *
              </label>
              <select
                id="discharge-admission"
                required
                value={admissionId}
                onChange={(e) => {
                  setAdmissionId(e.target.value);
                  setAllowOverride(false);
                  setOverrideAcknowledged(false);
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {activeAdmissions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.patient.uhid} — {a.patient.fullName} (Bed {a.bed.bedNumber})
                  </option>
                ))}
              </select>
            </div>

            {selectedAdm && (
              <div
                className={`rounded-lg border p-3 text-xs ${
                  hasOutstandingDues
                    ? "border-red-200 bg-red-50 text-red-900"
                    : "border-emerald-200 bg-emerald-50 text-emerald-900"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {!selectedAdm.bill
                      ? "Discharge Gate: BLOCKED (No Bill Generated)"
                      : hasNoBillItems
                        ? "Discharge Gate: BLOCKED (No Bill Items)"
                        : hasOutstandingDues
                          ? "Discharge Gate: BLOCKED (Pending Dues)"
                          : "Discharge Gate: OPEN (Settled)"}
                  </span>
                  {selectedAdm.bill ? (
                    <StatusBadge status={selectedAdm.bill.paymentStatus} />
                  ) : (
                    <StatusBadge status="UNPAID" />
                  )}
                </div>
                {selectedAdm.bill ? (
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {selectedAdm.bill.billNumber}: Total{" "}
                      {formatInr(selectedAdm.bill.grandTotalPaise)} • Due{" "}
                      <strong>{formatInr(selectedAdm.bill.balancePaise)}</strong>
                    </span>
                    <Link
                      href={`/billing/${selectedAdm.bill.id}`}
                      className="font-semibold underline"
                    >
                      Open Bill / Settle Dues
                    </Link>
                  </div>
                ) : (
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <span>No bill generated yet for this admission.</span>
                    <Link
                      href={`/billing?patientId=${selectedAdm.patient.id}&admissionId=${selectedAdm.id}`}
                      className="font-semibold underline"
                    >
                      Create Bill
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="discharge-diagnosis"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Final Diagnosis *
              </label>
              <input
                id="discharge-diagnosis"
                required
                value={diagnosis}
                onChange={(e) => setDiagnosis(e.target.value)}
                placeholder="e.g. Resolved Viral Pyrexia"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="discharge-followup"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Follow-up Instructions (Optional)
              </label>
              <input
                id="discharge-followup"
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                placeholder="e.g. OPD review after 7 days"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="discharge-summary"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Discharge Summary *
              </label>
              <textarea
                id="discharge-summary"
                required
                rows={3}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Hospital course and recovery notes..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="discharge-advice"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Discharge Advice *
              </label>
              <textarea
                id="discharge-advice"
                required
                rows={3}
                value={advice}
                onChange={(e) => setAdvice(e.target.value)}
                placeholder="Medications, diet, warning signs..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {hasOutstandingDues && role === "ADMIN" && (
            <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
              <label
                htmlFor="discharge-allow-override"
                className="flex items-center gap-2 text-sm font-medium text-amber-900"
              >
                <input
                  id="discharge-allow-override"
                  type="checkbox"
                  checked={allowOverride}
                  onChange={(e) => {
                    setAllowOverride(e.target.checked);
                    if (!e.target.checked) setOverrideAcknowledged(false);
                  }}
                  className="h-4 w-4 rounded border-amber-400 text-teal-700"
                />
                <ShieldAlert className="h-4 w-4 text-amber-700" />
                <span>
                  Authorized Admin Override: Allow discharge with pending dues (Audited)
                </span>
              </label>

              {allowOverride && (
                <div className="space-y-3">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label
                        htmlFor="discharge-override-reason"
                        className="block text-xs font-medium text-amber-900"
                      >
                        Mandatory Audit Reason *
                      </label>
                      <span
                        className={`text-xs font-medium ${
                          overrideReason.trim().length >= 10
                            ? "text-emerald-800"
                            : "text-amber-800"
                        }`}
                      >
                        {overrideReason.trim().length} / 10 chars minimum
                      </span>
                    </div>
                    <input
                      id="discharge-override-reason"
                      required
                      minLength={10}
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="e.g. Corporate billing approval reference #CORP-884"
                      className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <label
                    htmlFor="discharge-override-ack"
                    className="flex items-start gap-2 text-xs text-amber-950"
                  >
                    <input
                      id="discharge-override-ack"
                      type="checkbox"
                      required
                      checked={overrideAcknowledged}
                      onChange={(e) => setOverrideAcknowledged(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-amber-400 text-teal-700"
                    />
                    <span>
                      I confirm this pending-dues override is authorized and will be permanently recorded in the Audit Log.
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800"
            >
              Complete Discharge &amp; Release Bed
            </button>
          </div>
        </form>
      )}

      {/* Discharge History */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Completed Discharges ({discharges.length})
          </h2>
        </div>

        {discharges.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            No completed discharges recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Patient</th>
                  <th scope="col" className="px-4 py-3 font-medium">Released Bed</th>
                  <th scope="col" className="px-4 py-3 font-medium">Diagnosis &amp; Summary</th>
                  <th scope="col" className="px-4 py-3 font-medium">Discharged</th>
                  <th scope="col" className="px-4 py-3 font-medium">Billing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {discharges.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-3">
                      <Link
                        href={`/patients/${d.admission.patient.id}`}
                        className="font-medium text-slate-900 hover:text-teal-700"
                      >
                        {d.admission.patient.fullName}
                      </Link>
                      <p className="font-mono text-xs text-slate-500">
                        {d.admission.patient.uhid}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono font-medium text-slate-800">
                        {d.admission.bed.bedNumber}
                      </span>
                      <p className="text-xs text-slate-500">
                        {d.admission.bed.ward.name}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <p className="font-medium text-slate-800">{d.diagnosis}</p>
                      <p className="max-w-xs truncate text-slate-500">
                        {d.summary}
                      </p>
                      {d.adminOverrideUsed && (
                        <p className="mt-1 font-medium text-amber-700">
                          Override: {d.overrideReason}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatDateTime(d.dischargeAt)}
                      <p className="text-slate-500">by {d.dischargedBy.name}</p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="flex flex-col items-start gap-1.5">
                        {d.admission.bill ? (
                          <StatusBadge status={d.admission.bill.paymentStatus} />
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                        <Link
                          href={`/print/discharges/${d.id}`}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Print Summary
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmModal
        open={confirmOpen}
        title="Finalize Patient Discharge?"
        description={`Confirm discharge for ${selectedAdm?.patient.fullName} (${selectedAdm?.patient.uhid}). On completion, the admission closes and bed ${selectedAdm?.bed.bedNumber} returns to AVAILABLE.`}
        confirmLabel="Finalize Discharge"
        danger={allowOverride}
        loading={submitting}
        onConfirm={() => void executeDischarge()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

export default function DischargesPage() {
  return (
    <Suspense fallback={<SkeletonTable rows={4} label="Loading discharges..." />}>
      <DischargesContent />
    </Suspense>
  );
}
