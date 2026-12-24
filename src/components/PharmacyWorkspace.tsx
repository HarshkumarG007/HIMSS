"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Lock, PackageCheck, Pill, Plus, ShoppingCart } from "lucide-react";
import { formatInr } from "@/lib/format";

interface MedItem {
  id: string;
  code: string;
  genericName: string;
  brandName: string | null;
  dosageForm: string;
  strength: string;
  drugSchedule: string;
  gstRateBps: number;
  mrpPaise: number;
  reorderLevel: number;
  usableStock: number;
  expiredStock: number;
  recalledStock: number;
  lowStock: boolean;
}

interface BatchItem {
  id: string;
  medicationId: string;
  batchNumber: string;
  expiryDate: string;
  quantityOnHand: number;
  unitCostPaise: number;
  mrpPaise: number;
  supplierName: string | null;
  recallLocked: boolean;
  recallReason: string | null;
  medication: { code: string; genericName: string; strength: string; drugSchedule: string };
}

interface PoItem {
  id: string;
  poNumber: string;
  supplierName: string;
  status: string;
  totalEstimatedPaise: number;
  createdAt: string;
  goodsReceipts: Array<{
    id: string;
    quantityReceived: number;
    invoiceNumber: string | null;
    medication: { code: string; genericName: string };
    batch: { batchNumber: string };
  }>;
}

interface DispenseItem {
  id: string;
  dispenseNumber: string;
  quantityDispensed: number;
  lineTotalPaise: number;
  allergyConflictAcked: boolean;
  allergyConflictReason: string | null;
  createdAt: string;
  patient: { uhid: string; fullName: string };
  medication: { code: string; genericName: string; drugSchedule: string };
  batch: { batchNumber: string; expiryDate: string };
}

interface PatientOpt {
  id: string;
  uhid: string;
  fullName: string;
}

type TabKey = "dispense" | "catalog" | "batches" | "orders";

export function PharmacyWorkspace({
  canManage,
  canDispense,
}: {
  canManage: boolean;
  canDispense: boolean;
}) {
  const [tab, setTab] = useState<TabKey>(canDispense ? "dispense" : "catalog");
  const [catalog, setCatalog] = useState<MedItem[]>([]);
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [orders, setOrders] = useState<PoItem[]>([]);
  const [dispenses, setDispenses] = useState<DispenseItem[]>([]);
  const [patients, setPatients] = useState<PatientOpt[]>([]);
  const [loadedAtMs, setLoadedAtMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Catalog form
  const [medCode, setMedCode] = useState("");
  const [genericName, setGenericName] = useState("");
  const [brandName, setBrandName] = useState("");
  const [dosageForm, setDosageForm] = useState("Tablet");
  const [strength, setStrength] = useState("500mg");
  const [drugSchedule, setDrugSchedule] = useState("NONE");
  const [mrpRupees, setMrpRupees] = useState("50");
  const [reorderLevel, setReorderLevel] = useState("10");

  // Batch form
  const [batchMedId, setBatchMedId] = useState("");
  const [batchNumber, setBatchNumber] = useState("");
  const [batchExpiry, setBatchExpiry] = useState("2028-12-31");
  const [batchQty, setBatchQty] = useState("100");
  const [batchCostRupees, setBatchCostRupees] = useState("25");
  const [batchMrpRupees, setBatchMrpRupees] = useState("50");
  const [recallTargetId, setRecallTargetId] = useState("");
  const [recallReason, setRecallReason] = useState("");

  // PO / GRN form
  const [poSupplier, setPoSupplier] = useState("");
  const [poEstRupees, setPoEstRupees] = useState("5000");
  const [grnPoId, setGrnPoId] = useState("");
  const [grnMedId, setGrnMedId] = useState("");
  const [grnBatchNo, setGrnBatchNo] = useState("");
  const [grnExpiry, setGrnExpiry] = useState("2028-12-31");
  const [grnQty, setGrnQty] = useState("50");
  const [grnCostRupees, setGrnCostRupees] = useState("25");
  const [grnMrpRupees, setGrnMrpRupees] = useState("50");

  // Dispense form
  const [dispPatientId, setDispPatientId] = useState("");
  const [dispMedId, setDispMedId] = useState("");
  const [dispQty, setDispQty] = useState("1");
  const [dispAllergyAlerts, setDispAllergyAlerts] = useState<Array<{ message: string }>>([]);
  const [dispAck, setDispAck] = useState(false);
  const [dispReason, setDispReason] = useState("");

  const fetchAll = useCallback(async () => {
    const [cRes, bRes, oRes, dRes, pRes] = await Promise.all([
      fetch("/api/pharmacy/catalog", { cache: "no-store" }),
      fetch("/api/pharmacy/batches", { cache: "no-store" }),
      fetch("/api/pharmacy/purchase-orders", { cache: "no-store" }),
      fetch("/api/pharmacy/dispenses", { cache: "no-store" }),
      fetch("/api/patients?limit=50", { cache: "no-store" }),
    ]);
    const [cj, bj, oj, dj, pj] = await Promise.all([
      cRes.json(),
      bRes.json(),
      oRes.json(),
      dRes.json(),
      pRes.json(),
    ]);
    return {
      catalog: cRes.ok ? (cj.data ?? []) : null,
      batches: bRes.ok ? (bj.data ?? []) : null,
      orders: oRes.ok ? (oj.data ?? []) : null,
      dispenses: dRes.ok ? (dj.data ?? []) : null,
      patients: pRes.ok ? (pj.data?.patients ?? []) : null,
      nowMs: Date.now(),
    };
  }, []);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const data = await fetchAll();
      if (data.catalog) setCatalog(data.catalog);
      if (data.batches) setBatches(data.batches);
      if (data.orders) setOrders(data.orders);
      if (data.dispenses) setDispenses(data.dispenses);
      if (data.patients) setPatients(data.patients);
      setLoadedAtMs(data.nowMs);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load pharmacy data");
    }
  }, [fetchAll]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        if (data.catalog) setCatalog(data.catalog);
        if (data.batches) setBatches(data.batches);
        if (data.orders) setOrders(data.orders);
        if (data.dispenses) setDispenses(data.dispenses);
        if (data.patients) setPatients(data.patients);
        setLoadedAtMs(data.nowMs);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Failed to load pharmacy data");
      });
    return () => {
      active = false;
    };
  }, [fetchAll]);

  async function submitJson(url: string, body: Record<string, unknown>, okMsg: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json?.error?.code === "ALLERGY_CONFLICT_REQUIRES_ACK") {
          setDispAllergyAlerts(json?.error?.details?.alerts ?? []);
        }
        throw new Error(json?.error?.message ?? "Request failed");
      }
      setNotice(okMsg);
      setDispAllergyAlerts([]);
      setDispAck(false);
      setDispReason("");
      await loadAll();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Pharmacy &amp; Inventory</h1>
          <p className="text-sm text-slate-600">
            FEFO batch allocation, expiry &amp; recall locks, PO/GRN receiving, and deterministic allergy screening.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          6-class allergy screen — NOT a licensed drug-interaction DB
        </span>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2" role="tablist">
        {(
          [
            ["dispense", "Dispense (FEFO)", Pill],
            ["catalog", "Drug Catalog", PackageCheck],
            ["batches", "Batches & Recalls", Lock],
            ["orders", "Purchase Orders & GRN", ShoppingCart],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ${
              tab === key
                ? "bg-teal-700 text-white"
                : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      {tab === "dispense" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">FEFO Medication Dispense</h2>
            {!canDispense ? (
              <p className="mt-2 text-sm text-slate-600">
                Clinical separation of duties: only <strong>PHARMACIST</strong> accounts may dispense medications.
              </p>
            ) : (
              <form
                className="mt-4 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitJson(
                    "/api/pharmacy/dispenses",
                    {
                      patientId: dispPatientId,
                      medicationId: dispMedId,
                      quantity: Number(dispQty),
                      ...(dispAck ? { allergyConflictAcked: true, allergyConflictReason: dispReason } : {}),
                    },
                    "Medication dispensed via FEFO and logged immutably."
                  );
                }}
              >
                <label className="block text-sm font-medium text-slate-700">
                  Patient
                  <select
                    required
                    value={dispPatientId}
                    onChange={(e) => setDispPatientId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">Select patient…</option>
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.fullName} ({p.uhid})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm font-medium text-slate-700">
                  Medication (usable FEFO stock shown)
                  <select
                    required
                    value={dispMedId}
                    onChange={(e) => setDispMedId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">Select medication…</option>
                    {catalog.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.genericName} {m.strength} ({m.code}) — usable: {m.usableStock}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm font-medium text-slate-700">
                  Quantity
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    required
                    value={dispQty}
                    onChange={(e) => setDispQty(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
                {dispAllergyAlerts.length > 0 && (
                  <div className="space-y-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
                    <p className="font-semibold">Allergy Conflict Detected — Acknowledgement Required</p>
                    <ul className="list-disc pl-5">
                      {dispAllergyAlerts.map((a, i) => (
                        <li key={i}>{a.message}</li>
                      ))}
                    </ul>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={dispAck} onChange={(e) => setDispAck(e.target.checked)} />
                      Override after prescriber confirmation
                    </label>
                    <input
                      type="text"
                      placeholder="Clinical rationale (min 5 chars)"
                      value={dispReason}
                      onChange={(e) => setDispReason(e.target.value)}
                      className="w-full rounded border border-red-300 px-2.5 py-1.5 text-sm"
                    />
                  </div>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  <Pill className="h-4 w-4" aria-hidden="true" />
                  Dispense via FEFO
                </button>
              </form>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Recent Immutable Dispenses</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 pr-3">Dispense #</th>
                    <th className="py-2 pr-3">Patient</th>
                    <th className="py-2 pr-3">Medication / Lot</th>
                    <th className="py-2 pr-3">Qty</th>
                    <th className="py-2">MRP Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dispenses.map((d) => (
                    <tr key={d.id}>
                      <td className="py-2 pr-3 font-mono">{d.dispenseNumber}</td>
                      <td className="py-2 pr-3">{d.patient.uhid}</td>
                      <td className="py-2 pr-3">
                        {d.medication.genericName} <span className="text-slate-500">({d.batch.batchNumber})</span>
                      </td>
                      <td className="py-2 pr-3">{d.quantityDispensed}</td>
                      <td className="py-2">{formatInr(d.lineTotalPaise)}</td>
                    </tr>
                  ))}
                  {dispenses.length === 0 && (
                    <tr><td colSpan={5} className="py-4 text-slate-500">No dispenses recorded yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === "catalog" && (
        <div className="space-y-6">
          {canManage && (
            <form
              className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                void submitJson(
                  "/api/pharmacy/catalog",
                  {
                    code: medCode,
                    genericName,
                    ...(brandName ? { brandName } : {}),
                    dosageForm,
                    strength,
                    drugSchedule,
                    mrpPaise: Math.round(Number(mrpRupees) * 100),
                    reorderLevel: Number(reorderLevel),
                  },
                  `Added ${genericName} to drug catalog.`
                ).then((ok) => {
                  if (ok) {
                    setMedCode("");
                    setGenericName("");
                    setBrandName("");
                  }
                });
              }}
            >
              <input required placeholder="Code (e.g. AMOX500)" value={medCode} onChange={(e) => setMedCode(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required placeholder="Generic Name" value={genericName} onChange={(e) => setGenericName(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input placeholder="Brand Name (opt.)" value={brandName} onChange={(e) => setBrandName(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required placeholder="Form (Tablet/Syrup)" value={dosageForm} onChange={(e) => setDosageForm(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required placeholder="Strength (500mg)" value={strength} onChange={(e) => setStrength(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <select value={drugSchedule} onChange={(e) => setDrugSchedule(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
                <option value="NONE">OTC / General</option>
                <option value="H">Schedule H</option>
                <option value="H1">Schedule H1</option>
                <option value="X">Schedule X</option>
              </select>
              <input required type="number" min="0" step="0.01" placeholder="MRP (₹)" value={mrpRupees} onChange={(e) => setMrpRupees(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required type="number" min="0" placeholder="Reorder Level" value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <button type="submit" disabled={busy} className="inline-flex items-center justify-center gap-1 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 sm:col-span-4">
                <Plus className="h-4 w-4" aria-hidden="true" /> Add Medication to Catalog
              </button>
            </form>
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Medication</th>
                  <th className="px-4 py-3">Schedule</th>
                  <th className="px-4 py-3">MRP</th>
                  <th className="px-4 py-3">Usable / Expired / Recalled</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {catalog.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-3 font-mono text-xs">{m.code}</td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-slate-900">{m.genericName}</span> {m.strength}
                      {m.brandName ? <span className="block text-xs text-slate-500">{m.brandName} · {m.dosageForm}</span> : null}
                    </td>
                    <td className="px-4 py-3 text-xs">{m.drugSchedule}</td>
                    <td className="px-4 py-3">{formatInr(m.mrpPaise)}</td>
                    <td className="px-4 py-3 text-xs">
                      <span className={m.lowStock ? "font-semibold text-amber-700" : "text-emerald-700"}>
                        {m.usableStock}{m.lowStock ? " (LOW)" : ""}
                      </span>{" "}
                      / <span className="text-slate-500">{m.expiredStock} exp</span> /{" "}
                      <span className="text-red-700">{m.recalledStock} rec</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "batches" && (
        <div className="space-y-6">
          {canManage && (
            <div className="grid gap-4 lg:grid-cols-2">
              <form
                className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitJson(
                    "/api/pharmacy/batches",
                    {
                      medicationId: batchMedId,
                      batchNumber,
                      expiryDate: new Date(`${batchExpiry}T23:59:59Z`).toISOString(),
                      quantityOnHand: Number(batchQty),
                      unitCostPaise: Math.round(Number(batchCostRupees) * 100),
                      mrpPaise: Math.round(Number(batchMrpRupees) * 100),
                    },
                    `Added batch ${batchNumber}.`
                  );
                }}
              >
                <h2 className="text-base font-semibold text-slate-900">Add Opening Stock Batch</h2>
                <select required value={batchMedId} onChange={(e) => setBatchMedId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                  <option value="">Select medication…</option>
                  {catalog.map((m) => <option key={m.id} value={m.id}>{m.genericName} {m.strength}</option>)}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input required placeholder="Batch #" value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <input required type="date" value={batchExpiry} onChange={(e) => setBatchExpiry(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <input required type="number" min="0" placeholder="Qty" value={batchQty} onChange={(e) => setBatchQty(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <input required type="number" min="0" step="0.01" placeholder="Cost ₹" value={batchCostRupees} onChange={(e) => setBatchCostRupees(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <input required type="number" min="0" step="0.01" placeholder="MRP ₹" value={batchMrpRupees} onChange={(e) => setBatchMrpRupees(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </div>
                <button type="submit" disabled={busy} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white">Add Batch</button>
              </form>

              <form
                className="space-y-3 rounded-xl border border-red-200 bg-white p-5 shadow-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitJson(
                    `/api/pharmacy/batches/${recallTargetId}/recall`,
                    { recallReason },
                    "Batch recall-locked permanently."
                  );
                }}
              >
                <h2 className="text-base font-semibold text-red-900">Recall-Lock Batch</h2>
                <select required value={recallTargetId} onChange={(e) => setRecallTargetId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                  <option value="">Select batch to lock…</option>
                  {batches.filter((b) => !b.recallLocked).map((b) => (
                    <option key={b.id} value={b.id}>{b.medication.genericName} — {b.batchNumber}</option>
                  ))}
                </select>
                <input required minLength={5} placeholder="Recall notice / reason (min 5 chars)" value={recallReason} onChange={(e) => setRecallReason(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <button type="submit" disabled={busy} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white">Lock Batch (Recall)</button>
              </form>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Medication</th>
                  <th className="px-4 py-3">Batch #</th>
                  <th className="px-4 py-3">Expiry</th>
                  <th className="px-4 py-3">Qty</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => {
                  const expired = loadedAtMs > 0 && new Date(b.expiryDate).getTime() < loadedAtMs;
                  return (
                    <tr key={b.id}>
                      <td className="px-4 py-2.5">{b.medication.genericName} {b.medication.strength}</td>
                      <td className="px-4 py-2.5 font-mono text-xs">{b.batchNumber}</td>
                      <td className="px-4 py-2.5 text-xs">{b.expiryDate.slice(0, 10)}</td>
                      <td className="px-4 py-2.5">{b.quantityOnHand}</td>
                      <td className="px-4 py-2.5 text-xs font-semibold">
                        {b.recallLocked ? (
                          <span className="text-red-700">RECALLED ({b.recallReason})</span>
                        ) : expired ? (
                          <span className="text-amber-700">EXPIRED</span>
                        ) : (
                          <span className="text-emerald-700">USABLE</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "orders" && (
        <div className="grid gap-6 lg:grid-cols-2">
          {canManage && (
            <>
              <form
                className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitJson(
                    "/api/pharmacy/purchase-orders",
                    {
                      supplierName: poSupplier,
                      totalEstimatedPaise: Math.round(Number(poEstRupees) * 100),
                      status: "ORDERED",
                    },
                    "Purchase order created."
                  );
                }}
              >
                <h2 className="text-base font-semibold text-slate-900">Create Purchase Order</h2>
                <input required placeholder="Supplier Name" value={poSupplier} onChange={(e) => setPoSupplier(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <input required type="number" min="0" step="0.01" placeholder="Estimated Total (₹)" value={poEstRupees} onChange={(e) => setPoEstRupees(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <button type="submit" disabled={busy} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white">Create PO</button>
              </form>

              <form
                className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitJson(
                    `/api/pharmacy/purchase-orders/${grnPoId}/receive`,
                    {
                      medicationId: grnMedId,
                      batchNumber: grnBatchNo,
                      expiryDate: new Date(`${grnExpiry}T23:59:59Z`).toISOString(),
                      quantityReceived: Number(grnQty),
                      unitCostPaise: Math.round(Number(grnCostRupees) * 100),
                      mrpPaise: Math.round(Number(grnMrpRupees) * 100),
                    },
                    "Goods receipt (GRN) recorded and batch stock incremented."
                  );
                }}
              >
                <h2 className="text-base font-semibold text-slate-900">Receive Goods (GRN)</h2>
                <select required value={grnPoId} onChange={(e) => setGrnPoId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                  <option value="">Select PO…</option>
                  {orders.filter((o) => o.status !== "CANCELLED").map((o) => (
                    <option key={o.id} value={o.id}>{o.poNumber} — {o.supplierName}</option>
                  ))}
                </select>
                <select required value={grnMedId} onChange={(e) => setGrnMedId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                  <option value="">Select medication…</option>
                  {catalog.map((m) => <option key={m.id} value={m.id}>{m.genericName} {m.strength}</option>)}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input required placeholder="Batch #" value={grnBatchNo} onChange={(e) => setGrnBatchNo(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <input required type="date" value={grnExpiry} onChange={(e) => setGrnExpiry(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <input required type="number" min="1" placeholder="Qty Received" value={grnQty} onChange={(e) => setGrnQty(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <input required type="number" min="0" step="0.01" placeholder="Cost ₹" value={grnCostRupees} onChange={(e) => setGrnCostRupees(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <input required type="number" min="0" step="0.01" placeholder="MRP ₹" value={grnMrpRupees} onChange={(e) => setGrnMrpRupees(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </div>
                <button type="submit" disabled={busy} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white">Post GRN</button>
              </form>
            </>
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm lg:col-span-2">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">PO #</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Estimate</th>
                  <th className="px-4 py-3">Receipts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-2.5 font-mono text-xs">{o.poNumber}</td>
                    <td className="px-4 py-2.5">{o.supplierName}</td>
                    <td className="px-4 py-2.5 text-xs font-semibold">{o.status}</td>
                    <td className="px-4 py-2.5">{formatInr(o.totalEstimatedPaise)}</td>
                    <td className="px-4 py-2.5 text-xs">{o.goodsReceipts.length} GRN(s)</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
