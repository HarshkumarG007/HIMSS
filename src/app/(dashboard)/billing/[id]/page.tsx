"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Plus,
  Trash2,
  CreditCard,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { formatDateTime, formatInr } from "@/lib/format";
import { computeStayDays } from "@/lib/ist";
import { percentToBps, rupeesToPaise } from "@/lib/money";
import { SAMPLE_RATE_CATALOG } from "@/lib/rates";
import { StatusBadge } from "@/components/StatusBadge";
import { SkeletonTable } from "@/components/LoadingSkeleton";
import { useDashboardUser } from "@/components/DashboardAuthProvider";

interface BillDetail {
  id: string;
  billNumber: string;
  subtotalPaise: number;
  discountPaise: number;
  taxRateBps: number;
  taxPaise: number;
  grandTotalPaise: number;
  amountPaidPaise: number;
  balancePaise: number;
  paymentStatus: "NO_CHARGE" | "UNPAID" | "PARTIALLY_PAID" | "PAID";
  patient: { id: string; uhid: string; fullName: string; phone: string };
  admission: {
    id: string;
    status: "ADMITTED" | "DISCHARGED";
    admissionAt: string;
    bed: { bedNumber: string; dailyRatePaise: number; ward: { name: string } };
  } | null;
  items: Array<{
    id: string;
    category: string;
    description: string;
    quantity: number;
    unitPricePaise: number;
    totalPaise: number;
  }>;
  payments: Array<{
    id: string;
    kind?: "PAYMENT" | "REFUND";
    amountPaise: number;
    mode: string;
    reference: string | null;
    reason?: string | null;
    paidAt: string;
    recordedBy: { name: string };
  }>;
}

export default function BillDetailPage() {
  const currentUser = useDashboardUser();
  const isAdmin = currentUser.role === "ADMIN";
  const params = useParams<{ id: string }>();
  const id = params.id;

  const [bill, setBill] = useState<BillDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Add item state
  const [category, setCategory] = useState("PROCEDURE");
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPriceInr, setUnitPriceInr] = useState("500");
  const [addingItem, setAddingItem] = useState(false);

  // Adjustments state
  const [discountInr, setDiscountInr] = useState("0");
  const [taxPercent, setTaxPercent] = useState("0");
  const [savingAdj, setSavingAdj] = useState(false);

  // Payment state
  const [payAmountInr, setPayAmountInr] = useState("");
  const [payMode, setPayMode] = useState("UPI");
  const [payRef, setPayRef] = useState("");
  const [recordingPay, setRecordingPay] = useState(false);
  const payAttemptKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  // Admin refund state
  const [refundAmountInr, setRefundAmountInr] = useState("");
  const [refundMode, setRefundMode] = useState("UPI");
  const [refundRef, setRefundRef] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [recordingRefund, setRecordingRefund] = useState(false);
  const refundAttemptKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    apiFetch<{ bill: BillDetail }>(`/api/bills/${id}`)
      .then((data) => {
        if (!active) return;
        setBill(data.bill);
        setDiscountInr((data.bill.discountPaise / 100).toFixed(2));
        setTaxPercent((data.bill.taxRateBps / 100).toFixed(2));
        if (data.bill.balancePaise > 0) {
          setPayAmountInr((data.bill.balancePaise / 100).toFixed(2));
        } else {
          setPayAmountInr("");
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load bill");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id, refreshTick]);

  const reloadBill = useCallback(() => setRefreshTick((n) => n + 1), []);

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    setAddingItem(true);
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/bills/${id}/items`, {
        method: "POST",
        body: JSON.stringify({
          category,
          description,
          quantity: Number(quantity),
          unitPricePaise: rupeesToPaise(unitPriceInr.trim() || "0"),
        }),
      });
      setDescription("");
      setSuccess("Charge item added and totals recalculated.");
      reloadBill();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add bill item");
    } finally {
      setAddingItem(false);
    }
  }

  async function handleDeleteItem(itemId: string) {
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/bills/${id}/items/${itemId}`, { method: "DELETE" });
      setSuccess("Charge item removed.");
      reloadBill();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove item");
    }
  }

  async function handleSaveAdjustments(e: React.FormEvent) {
    e.preventDefault();
    setSavingAdj(true);
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/bills/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          discountPaise: rupeesToPaise(discountInr.trim() || "0"),
          taxRateBps: percentToBps(taxPercent.trim() || "0"),
        }),
      });
      setSuccess("Discount & tax updated.");
      reloadBill();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update discount/tax");
    } finally {
      setSavingAdj(false);
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    setRecordingPay(true);
    setError(null);
    setSuccess(null);
    const amountTrimmed = payAmountInr.trim() || "0";
    const refTrimmed = payRef.trim();
    const fingerprint = JSON.stringify([id, amountTrimmed, payMode, refTrimmed]);
    if (payAttemptKeyRef.current?.fingerprint !== fingerprint) {
      const nextKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `pay_${crypto.randomUUID()}`
          : `pay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      payAttemptKeyRef.current = { fingerprint, key: nextKey };
    }
    const idempotencyKey = payAttemptKeyRef.current.key;

    try {
      const res = await apiFetch<{ bill: BillDetail; idempotentReplay?: boolean }>(
        `/api/bills/${id}/payments`,
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          body: JSON.stringify({
            amountPaise: rupeesToPaise(amountTrimmed),
            mode: payMode,
            reference: refTrimmed || null,
          }),
        }
      );
      payAttemptKeyRef.current = null;
      setPayRef("");
      setSuccess(
        res.idempotentReplay
          ? "Payment retry confirmed cleanly (no duplicate charge)."
          : "Payment recorded and balance updated."
      );
      reloadBill();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed");
    } finally {
      setRecordingPay(false);
    }
  }

  async function handleRecordRefund(e: React.FormEvent) {
    e.preventDefault();
    setRecordingRefund(true);
    setError(null);
    setSuccess(null);
    const amountTrimmed = refundAmountInr.trim() || "0";
    const refTrimmed = refundRef.trim();
    const reasonTrimmed = refundReason.trim();
    const fingerprint = JSON.stringify([
      "REFUND",
      id,
      amountTrimmed,
      refundMode,
      refTrimmed,
      reasonTrimmed,
    ]);
    if (refundAttemptKeyRef.current?.fingerprint !== fingerprint) {
      const nextKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `ref_${crypto.randomUUID()}`
          : `ref_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      refundAttemptKeyRef.current = { fingerprint, key: nextKey };
    }
    const idempotencyKey = refundAttemptKeyRef.current.key;

    try {
      const res = await apiFetch<{ bill: BillDetail; idempotentReplay?: boolean }>(
        `/api/bills/${id}/refunds`,
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          body: JSON.stringify({
            amountPaise: rupeesToPaise(amountTrimmed),
            mode: refundMode,
            reference: refTrimmed || null,
            reason: reasonTrimmed,
          }),
        }
      );
      refundAttemptKeyRef.current = null;
      setRefundAmountInr("");
      setRefundRef("");
      setRefundReason("");
      setSuccess(
        res.idempotentReplay
          ? "Refund retry confirmed cleanly (no duplicate refund)."
          : "Refund recorded and net collected credit updated."
      );
      reloadBill();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Refund failed");
    } finally {
      setRecordingRefund(false);
    }
  }

  if (loading) {
    return <SkeletonTable rows={6} label="Loading bill details..." />;
  }

  if (!bill) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        {error || "Bill not found."}
      </div>
    );
  }

  const isLocked = bill.admission?.status === "DISCHARGED";

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/billing"
            aria-label="Back to billing"
            className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-mono text-2xl font-bold text-slate-900">
                {bill.billNumber}
              </h1>
              <StatusBadge status={bill.paymentStatus} />
              {isLocked && <StatusBadge status="DISCHARGED" />}
            </div>
            <p className="mt-1 text-sm text-slate-600">
              Patient:{" "}
              <Link
                href={`/patients/${bill.patient.id}`}
                className="font-medium text-teal-800 hover:underline"
              >
                {bill.patient.fullName} ({bill.patient.uhid})
              </Link>
              {bill.admission &&
                ` • ${bill.admission.bed.ward.name} (${bill.admission.bed.bedNumber})`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/print/bills/${bill.id}`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Print Bill
          </Link>
          {bill.admission && bill.admission.status === "ADMITTED" && (
            <Link
              href={`/discharges?admissionId=${bill.admission.id}`}
              className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
            >
              Proceed to Discharge
            </Link>
          )}
        </div>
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

      {/* Totals Summary Bar */}
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Subtotal</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
            {formatInr(bill.subtotalPaise)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Discount</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-slate-700">
            -{formatInr(bill.discountPaise)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">
            Tax ({(bill.taxRateBps / 100).toFixed(2)}%)
          </p>
          <p className="mt-1 text-lg font-bold tabular-nums text-slate-700">
            +{formatInr(bill.taxPaise)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Grand Total</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
            {formatInr(bill.grandTotalPaise)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Paid</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-emerald-700">
            {formatInr(bill.amountPaidPaise)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Outstanding Balance</p>
          <p
            className={`mt-1 text-lg font-bold tabular-nums ${
              bill.balancePaise > 0 ? "text-red-700" : "text-emerald-700"
            }`}
          >
            {formatInr(bill.balancePaise)}
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left: Itemized Charges */}
        <div className="min-w-0 space-y-6 lg:col-span-2">
          {!isLocked && (
            <form
              onSubmit={handleAddItem}
              className="grid min-w-0 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-12"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-12">
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Plus className="h-4 w-4 text-teal-700" />
                  <span>Add Charge Line</span>
                </h2>
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  <select
                    aria-label="Quick-pick sample rate"
                    defaultValue=""
                    onChange={(e) => {
                      const picked = SAMPLE_RATE_CATALOG.find(
                        (item) => item.code === e.target.value
                      );
                      if (!picked) return;
                      setCategory(picked.category);
                      setDescription(picked.description);
                      setQuantity("1");
                      setUnitPriceInr((picked.unitPricePaise / 100).toFixed(2));
                    }}
                    className="w-full max-w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 sm:w-auto"
                  >
                    <option value="">Quick-pick rate...</option>
                    {SAMPLE_RATE_CATALOG.map((rate) => (
                      <option key={rate.code} value={rate.code}>
                        {rate.description} ({formatInr(rate.unitPricePaise)})
                      </option>
                    ))}
                  </select>
                  {bill.admission &&
                    (() => {
                      const stayDays = computeStayDays(bill.admission.admissionAt);
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            setCategory("ROOM_BED");
                            setDescription(
                              `${bill.admission!.bed.ward.name} - Bed ${bill.admission!.bed.bedNumber} (${stayDays} day${stayDays > 1 ? "s" : ""})`
                            );
                            setQuantity(String(stayDays));
                            setUnitPriceInr(
                              (bill.admission!.bed.dailyRatePaise / 100).toFixed(2)
                            );
                          }}
                          className="rounded border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                        >
                          Pre-fill Bed Stay ({stayDays}d x{" "}
                          {formatInr(bill.admission.bed.dailyRatePaise)})
                        </button>
                      );
                    })()}
                </div>
              </div>

              <select
                aria-label="Charge category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs sm:col-span-3"
              >
                <option value="ROOM_BED">ROOM / BED</option>
                <option value="CONSULTATION">CONSULTATION</option>
                <option value="PROCEDURE">PROCEDURE</option>
                <option value="LABORATORY">LABORATORY</option>
                <option value="PHARMACY">PHARMACY</option>
                <option value="OTHER">OTHER</option>
              </select>

              <input
                aria-label="Charge description"
                required
                placeholder="Charge description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:col-span-4"
              />

              <input
                aria-label="Quantity"
                type="number"
                min={1}
                required
                placeholder="Qty"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs sm:col-span-2"
              />

              <div className="flex gap-1.5 sm:col-span-3">
                <input
                  aria-label="Unit price in INR"
                  type="number"
                  step="0.01"
                  min={0}
                  required
                  placeholder="₹ Unit"
                  value={unitPriceInr}
                  onChange={(e) => setUnitPriceInr(e.target.value)}
                  className="min-w-0 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={addingItem}
                  className="shrink-0 rounded-lg bg-teal-700 px-3 py-2 text-xs font-medium text-white hover:bg-teal-800"
                >
                  Add
                </button>
              </div>
            </form>
          )}

          {/* Items Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-base font-semibold text-slate-900">
                Itemized Bill Lines ({bill.items.length})
              </h2>
            </div>
            {bill.items.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">
                No charges added yet. Add a room/bed or service charge above.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th scope="col" className="px-4 py-2.5 font-medium">Category</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">Description</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">Qty</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">Unit Price</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">Total</th>
                      {!isLocked && <th scope="col" className="px-4 py-2.5 font-medium">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {bill.items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-4 py-2.5 text-xs font-medium text-slate-600">
                          {item.category.replace(/_/g, " ")}
                        </td>
                        <td className="px-4 py-2.5 text-slate-900">
                          {item.description}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums">
                          {item.quantity}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-700">
                          {formatInr(item.unitPricePaise)}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums font-medium text-slate-900">
                          {formatInr(item.totalPaise)}
                        </td>
                        {!isLocked && (
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => void handleDeleteItem(item.id)}
                              className="rounded p-1 text-red-600 hover:bg-red-50"
                              aria-label="Delete item"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {!isLocked && (
            <form
              onSubmit={handleSaveAdjustments}
              className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div>
                <label
                  htmlFor="bill-discount-inr"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Discount (INR)
                </label>
                <input
                  id="bill-discount-inr"
                  type="number"
                  step="0.01"
                  min={0}
                  value={discountInr}
                  onChange={(e) => setDiscountInr(e.target.value)}
                  className="w-36 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label
                  htmlFor="bill-tax-percent"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Tax Rate (%)
                </label>
                <input
                  id="bill-tax-percent"
                  type="number"
                  step="0.01"
                  min={0}
                  max={100}
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(e.target.value)}
                  className="w-32 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={savingAdj}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {savingAdj ? "Updating..." : "Apply Discount / Tax"}
              </button>
            </form>
          )}
        </div>

        {/* Right: Record Payment & History */}
        <div className="min-w-0 space-y-6 lg:col-span-1">
          {bill.balancePaise > 0 && (
            <form
              onSubmit={handleRecordPayment}
              className="space-y-3.5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
                <CreditCard className="h-4 w-4 text-teal-700" />
                <span>Record Payment</span>
              </h2>

              <div>
                <label
                  htmlFor="payment-amount-inr"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Amount (INR) — Max {formatInr(bill.balancePaise)}
                </label>
                <input
                  id="payment-amount-inr"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={payAmountInr}
                  onChange={(e) => setPayAmountInr(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="payment-mode"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Payment Mode
                </label>
                <select
                  id="payment-mode"
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="UPI">UPI</option>
                  <option value="CASH">Cash</option>
                  <option value="CARD">Card</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="INSURANCE">Insurance</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="payment-reference"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  {payMode === "CASH"
                    ? "Receipt / Reference # (Optional)"
                    : "Transaction Reference # *"}
                </label>
                <input
                  id="payment-reference"
                  required={payMode !== "CASH"}
                  minLength={payMode === "CASH" ? undefined : 2}
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="e.g. DEMO-TXN-2026"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={recordingPay}
                className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {recordingPay ? "Recording..." : "Record Payment"}
              </button>
            </form>
          )}

          {isAdmin && bill.amountPaidPaise > 0 && (
            <form
              onSubmit={handleRecordRefund}
              className="space-y-3.5 rounded-xl border border-amber-200 bg-amber-50/40 p-5 shadow-sm"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Issue Refund (Admin)
              </h2>
              <p className="text-xs text-slate-600">
                Net Refundable Credit: {formatInr(bill.amountPaidPaise)}
              </p>

              <div>
                <label
                  htmlFor="refund-amount-inr"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Refund Amount (INR) — Max {formatInr(bill.amountPaidPaise)}
                </label>
                <input
                  id="refund-amount-inr"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={refundAmountInr}
                  onChange={(e) => setRefundAmountInr(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="refund-mode"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Refund Mode
                </label>
                <select
                  id="refund-mode"
                  value={refundMode}
                  onChange={(e) => setRefundMode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="UPI">UPI</option>
                  <option value="CASH">Cash</option>
                  <option value="CARD">Card</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="INSURANCE">Insurance</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="refund-reference"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  {refundMode === "CASH"
                    ? "Voucher / Receipt # (Optional)"
                    : "Refund Transaction Reference # *"}
                </label>
                <input
                  id="refund-reference"
                  required={refundMode !== "CASH"}
                  minLength={refundMode === "CASH" ? undefined : 2}
                  value={refundRef}
                  onChange={(e) => setRefundRef(e.target.value)}
                  placeholder="e.g. REFUND-TXN-2026"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="refund-reason"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Audit Reason (Min 5 chars) *
                </label>
                <input
                  id="refund-reason"
                  required
                  minLength={5}
                  maxLength={300}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="e.g. Cancelled diagnostic test item"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={recordingRefund}
                className="w-full rounded-lg bg-amber-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-amber-800 disabled:opacity-60"
              >
                {recordingRefund ? "Recording Refund..." : "Record Refund"}
              </button>
            </form>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">
              Payment History ({bill.payments.length})
            </h2>
            {bill.payments.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                No payments recorded yet.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {bill.payments.map((p) => {
                  const isRefund = p.kind === "REFUND";
                  return (
                    <div
                      key={p.id}
                      className={`rounded-lg border p-3 text-xs ${
                        isRefund
                          ? "border-amber-200 bg-amber-50/70"
                          : "border-slate-200 bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center justify-between font-semibold text-slate-900">
                        <span className={isRefund ? "text-amber-800" : ""}>
                          {isRefund ? `-${formatInr(p.amountPaise)}` : formatInr(p.amountPaise)}
                        </span>
                        <span className={isRefund ? "text-amber-800" : "text-emerald-700"}>
                          {isRefund ? `REFUND • ${p.mode}` : p.mode}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-500">
                        {formatDateTime(p.paidAt)} • by {p.recordedBy.name}
                      </p>
                      {p.reference && (
                        <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                          Ref: {p.reference}
                        </p>
                      )}
                      {p.reason && (
                        <p className="mt-0.5 text-[11px] text-amber-900">
                          Reason: {p.reason}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
