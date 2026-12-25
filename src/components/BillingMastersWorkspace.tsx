"use client";

import { useCallback, useEffect, useState } from "react";
import { formatInr } from "@/lib/format";

interface Tariff { id: string; code: string; category: string; description: string; hsnSacCode: string | null; unitPricePaise: number; gstRateBps: number; }
interface Claim { id: string; claimNumber: string; tpaName: string; schemeName: string | null; policyNumber: string; status: string; requestedPaise: number; approvedPaise: number; settledPaise: number; bill: { billNumber: string; grandTotalPaise: number }; }
interface Shift { id: string; shiftNumber: string; status: string; openingFloatPaise: number; expectedCashPaise: number; countedCashPaise: number | null; variancePaise: number | null; varianceNote: string | null; operator: { name: string }; }
interface BillOpt { id: string; billNumber: string; grandTotalPaise: number; }

export function BillingMastersWorkspace({ canWrite, canCash }: { canWrite: boolean; canCash: boolean }) {
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [bills, setBills] = useState<BillOpt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [tCode, setTCode] = useState("");
  const [tCat, setTCat] = useState("CONSULTATION");
  const [tDesc, setTDesc] = useState("");
  const [tPrice, setTPrice] = useState("500");

  const [cBillId, setCBillId] = useState("");
  const [cTpa, setCTpa] = useState("");
  const [cScheme, setCScheme] = useState("PM-JAY / Private");
  const [cPolicy, setCPolicy] = useState("");
  const [cReq, setCReq] = useState("1000");

  const [floatRupees, setFloatRupees] = useState("2000");
  const [closeCash, setCloseCash] = useState("2000");
  const [closeNote, setCloseNote] = useState("");

  const fetchAll = useCallback(async () => {
    const [tRes, cRes, sRes, bRes] = await Promise.all([
      fetch("/api/billing/tariffs", { cache: "no-store" }),
      fetch("/api/billing/claims", { cache: "no-store" }),
      fetch("/api/billing/cash-shifts", { cache: "no-store" }),
      fetch("/api/bills?limit=50", { cache: "no-store" }),
    ]);
    const [tj, cj, sj, bj] = await Promise.all([tRes.json(), cRes.json(), sRes.json(), bRes.json()]);
    return {
      tariffs: tRes.ok ? (tj.data ?? []) : null,
      claims: cRes.ok ? (cj.data ?? []) : null,
      shifts: sRes.ok ? (sj.data ?? []) : null,
      bills: bRes.ok ? (bj.data?.bills ?? []) : null,
    };
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const data = await fetchAll();
      if (data.tariffs) setTariffs(data.tariffs);
      if (data.claims) setClaims(data.claims);
      if (data.shifts) setShifts(data.shifts);
      if (data.bills) setBills(data.bills);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load billing masters");
    }
  }, [fetchAll]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        if (data.tariffs) setTariffs(data.tariffs);
        if (data.claims) setClaims(data.claims);
        if (data.shifts) setShifts(data.shifts);
        if (data.bills) setBills(data.bills);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Failed to load billing masters");
      });
    return () => {
      active = false;
    };
  }, [fetchAll]);

  async function postJson(url: string, body: Record<string, unknown>, okMsg: string) {
    setError(null);
    setNotice(null);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json();
    if (!res.ok) { setError(json?.error?.message ?? "Request failed"); return; }
    setNotice(okMsg);
    await loadAll();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Tariffs, TPA Claims &amp; Cash Drawer</h1>
        <p className="text-sm text-slate-600">DB-managed GST/HSN rate master, Ayushman Bharat / TPA pre-auth lifecycle, and shift cash reconciliation.</p>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Tariff Rate Master</h2>
        {canWrite && (
          <form className="mt-3 grid gap-2 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); void postJson("/api/billing/tariffs", { code: tCode, category: tCat, description: tDesc, unitPricePaise: Math.round(Number(tPrice) * 100) }, "Tariff added."); }}>
            <input required placeholder="Code" value={tCode} onChange={(e) => setTCode(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            <select value={tCat} onChange={(e) => setTCat(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm">
              {["CONSULTATION", "ROOM_BED", "PROCEDURE", "LABORATORY", "PHARMACY", "OTHER"].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input required placeholder="Description" value={tDesc} onChange={(e) => setTDesc(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            <input required type="number" min="0" step="0.01" placeholder="Rate ₹" value={tPrice} onChange={(e) => setTPrice(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            <button type="submit" className="rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-medium text-white">Add Tariff</button>
          </form>
        )}
        <div className="mt-3 overflow-x-auto">
        <table className="min-w-full text-left text-xs">
          <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">Code</th><th>Category</th><th>Description</th><th>Rate</th><th>GST</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{tariffs.map((t) => <tr key={t.id}><td className="py-2 font-mono">{t.code}</td><td>{t.category}</td><td>{t.description}</td><td>{formatInr(t.unitPricePaise)}</td><td>{(t.gstRateBps / 100).toFixed(2)}%</td></tr>)}</tbody>
        </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">TPA &amp; Insurance Pre-Auth / Claims</h2>
        {canWrite && (
          <form className="mt-3 grid gap-2 sm:grid-cols-6" onSubmit={(e) => { e.preventDefault(); void postJson("/api/billing/claims", { billId: cBillId, tpaName: cTpa, schemeName: cScheme, policyNumber: cPolicy, requestedPaise: Math.round(Number(cReq) * 100) }, "Pre-auth claim created."); }}>
            <select required value={cBillId} onChange={(e) => setCBillId(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"><option value="">Bill…</option>{bills.map((b) => <option key={b.id} value={b.id}>{b.billNumber}</option>)}</select>
            <input required placeholder="TPA / Insurer" value={cTpa} onChange={(e) => setCTpa(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            <input placeholder="Scheme (PM-JAY)" value={cScheme} onChange={(e) => setCScheme(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            <input required placeholder="Policy #" value={cPolicy} onChange={(e) => setCPolicy(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            <input required type="number" min="0" step="0.01" placeholder="Requested ₹" value={cReq} onChange={(e) => setCReq(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            <button type="submit" className="rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-medium text-white">Create Pre-Auth</button>
          </form>
        )}
        <div className="mt-3 overflow-x-auto">
        <table className="min-w-full text-left text-xs">
          <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">Claim #</th><th>Bill</th><th>TPA / Scheme</th><th>Status</th><th>Requested</th><th>Action</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {claims.map((c) => (
              <tr key={c.id}>
                <td className="py-2 font-mono">{c.claimNumber}</td>
                <td>{c.bill.billNumber}</td>
                <td>{c.tpaName}{c.schemeName ? ` · ${c.schemeName}` : ""}</td>
                <td className="font-semibold">{c.status}</td>
                <td>{formatInr(c.requestedPaise)}</td>
                <td>
                  {canWrite && c.status === "PRE_AUTH" && <button onClick={() => void postJson(`/api/billing/claims/${c.id}/transition`, { status: "SUBMITTED" }, "Claim submitted.")} className="rounded bg-slate-100 px-2 py-1 text-xs">Submit</button>}
                  {canWrite && c.status === "SUBMITTED" && <button onClick={() => void postJson(`/api/billing/claims/${c.id}/transition`, { status: "APPROVED", approvedPaise: c.requestedPaise }, "Claim approved.")} className="rounded bg-emerald-700 px-2 py-1 text-xs text-white">Approve</button>}
                  {canWrite && c.status === "APPROVED" && <button onClick={() => void postJson(`/api/billing/claims/${c.id}/transition`, { status: "SETTLED", settledPaise: c.approvedPaise || c.requestedPaise }, "Claim settled.")} className="rounded bg-teal-700 px-2 py-1 text-xs text-white">Settle</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Shift Cash-Drawer Handover</h2>
        {canCash && (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="text-xs font-medium text-slate-700">Opening Float ₹<input type="number" min="0" value={floatRupees} onChange={(e) => setFloatRupees(e.target.value)} className="mt-1 block w-32 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" /></label>
            <button onClick={() => void postJson("/api/billing/cash-shifts", { openingFloatPaise: Math.round(Number(floatRupees) * 100) }, "Cash shift opened.")} className="rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-medium text-white">Open Shift</button>
            <label className="ml-4 text-xs font-medium text-slate-700">Counted Close Cash ₹<input type="number" min="0" value={closeCash} onChange={(e) => setCloseCash(e.target.value)} className="mt-1 block w-36 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" /></label>
            <label className="text-xs font-medium text-slate-700">Variance Note (min 10 chars if diff ≠ 0)<input value={closeNote} onChange={(e) => setCloseNote(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm sm:w-64" /></label>
          </div>
        )}
        <div className="mt-3 overflow-x-auto">
        <table className="min-w-full text-left text-xs">
          <thead className="border-b border-slate-200 uppercase text-slate-600"><tr><th className="py-2">Shift #</th><th>Operator</th><th>Status</th><th>Float</th><th>Expected</th><th>Counted / Variance</th><th>Action</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shifts.map((s) => (
              <tr key={s.id}>
                <td className="py-2 font-mono">{s.shiftNumber}</td>
                <td>{s.operator.name}</td>
                <td className="font-semibold">{s.status}</td>
                <td>{formatInr(s.openingFloatPaise)}</td>
                <td>{formatInr(s.expectedCashPaise)}</td>
                <td>{s.countedCashPaise !== null ? `${formatInr(s.countedCashPaise)} (Δ ${formatInr(s.variancePaise ?? 0)})` : "Open"}</td>
                <td>{canCash && s.status === "OPEN" && <button onClick={() => void postJson(`/api/billing/cash-shifts/${s.id}/close`, { countedCashPaise: Math.round(Number(closeCash) * 100), ...(closeNote ? { varianceNote: closeNote } : {}) }, "Cash shift closed.")} className="rounded bg-slate-800 px-2 py-1 text-xs text-white">Close Shift</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>
    </div>
  );
}
