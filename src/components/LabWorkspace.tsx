"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, FlaskConical, Printer } from "lucide-react";
import { formatInr } from "@/lib/format";

interface LabTest {
  id: string;
  code: string;
  loincCode: string | null;
  name: string;
  sampleType: string;
  referenceRangeText: string | null;
  unit: string | null;
  pricePaise: number;
  tatTargetMinutes: number;
}

interface LabOrder {
  id: string;
  accessionNumber: string;
  status: string;
  priority: string;
  hasCriticalResult: boolean;
  criticalAckedAt: string | null;
  createdAt: string;
  patient: { id: string; uhid: string; fullName: string };
  test: { code: string; loincCode: string | null; name: string; sampleType: string; unit: string | null; referenceRangeText: string | null; tatTargetMinutes: number };
  results: Array<{ id: string; version: number; textValue: string; numericValue: number | null; unit: string | null; interpretation: string; amendmentReason: string | null }>;
}

interface PatientOpt { id: string; uhid: string; fullName: string; }

export function LabWorkspace({
  canOrder,
  canManage,
  canAckCritical,
}: {
  canOrder: boolean;
  canManage: boolean;
  canAckCritical: boolean;
}) {
  const [tests, setTests] = useState<LabTest[]>([]);
  const [orders, setOrders] = useState<LabOrder[]>([]);
  const [patients, setPatients] = useState<PatientOpt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [tCode, setTCode] = useState("");
  const [tLoinc, setTLoinc] = useState("");
  const [tName, setTName] = useState("");
  const [tSample, setTSample] = useState("Whole Blood (EDTA)");
  const [tUnit, setTUnit] = useState("g/dL");
  const [tPrice, setTPrice] = useState("400");

  const [oPatientId, setOPatientId] = useState("");
  const [oTestId, setOTestId] = useState("");
  const [oPriority, setOPriority] = useState("ROUTINE");

  const [rOrderId, setROrderId] = useState("");
  const [rNum, setRNum] = useState("");
  const [rText, setRText] = useState("");
  const [rAmend, setRAmend] = useState("");

  const [ackNote, setAckNote] = useState("");

  const fetchAll = useCallback(async () => {
    const [tRes, oRes, pRes] = await Promise.all([
      fetch("/api/lab/tests", { cache: "no-store" }),
      fetch("/api/lab/orders", { cache: "no-store" }),
      fetch("/api/patients?limit=50", { cache: "no-store" }),
    ]);
    const [tj, oj, pj] = await Promise.all([tRes.json(), oRes.json(), pRes.json()]);
    return {
      tests: tRes.ok ? (tj.data ?? []) : null,
      orders: oRes.ok ? (oj.data ?? []) : null,
      patients: pRes.ok ? (pj.data?.patients ?? []) : null,
    };
  }, []);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const data = await fetchAll();
      if (data.tests) setTests(data.tests);
      if (data.orders) setOrders(data.orders);
      if (data.patients) setPatients(data.patients);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load lab data");
    }
  }, [fetchAll]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        if (data.tests) setTests(data.tests);
        if (data.orders) setOrders(data.orders);
        if (data.patients) setPatients(data.patients);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Failed to load lab data");
      });
    return () => {
      active = false;
    };
  }, [fetchAll]);

  async function postJson(url: string, body: Record<string, unknown>, okMsg: string) {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Request failed");
      setNotice(okMsg);
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    }
  }

  const unackedCritical = orders.filter((o) => o.hasCriticalResult && !o.criticalAckedAt);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Laboratory &amp; Diagnostics (LIS)</h1>
          <p className="text-sm text-slate-600">
            Digital orders, accession tracking, append-only versioned results, LOINC mapping &amp; critical-value acknowledgement.
          </p>
        </div>
        {unackedCritical.length > 0 && (
          <span role="alert" className="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-900 ring-1 ring-red-300">
            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
            {unackedCritical.length} unacknowledged critical result(s)
          </span>
        )}
      </div>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        {canOrder && (
          <form
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void postJson("/api/lab/orders", { patientId: oPatientId, testId: oTestId, priority: oPriority }, "Lab order created.");
            }}
          >
            <h2 className="text-sm font-semibold text-slate-900">Order Diagnostic Test</h2>
            <select required value={oPatientId} onChange={(e) => setOPatientId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm">
              <option value="">Select patient…</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.uhid})</option>)}
            </select>
            <select required value={oTestId} onChange={(e) => setOTestId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm">
              <option value="">Select test…</option>
              {tests.map((t) => <option key={t.id} value={t.id}>{t.name} ({formatInr(t.pricePaise)})</option>)}
            </select>
            <select value={oPriority} onChange={(e) => setOPriority(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm">
              <option value="ROUTINE">ROUTINE</option>
              <option value="URGENT">URGENT</option>
              <option value="STAT">STAT</option>
            </select>
            <button type="submit" className="w-full rounded-lg bg-teal-700 px-3 py-2 text-sm font-medium text-white">Place Lab Order</button>
          </form>
        )}

        {canManage && (
          <form
            className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void postJson(
                "/api/lab/tests",
                {
                  code: tCode,
                  ...(tLoinc ? { loincCode: tLoinc } : {}),
                  name: tName,
                  sampleType: tSample,
                  unit: tUnit,
                  pricePaise: Math.round(Number(tPrice) * 100),
                },
                "Lab test added to catalogue."
              );
            }}
          >
            <h2 className="text-sm font-semibold text-slate-900">Add Lab Test to Catalogue</h2>
            <div className="grid grid-cols-2 gap-2">
              <input required placeholder="Code (e.g. HGB)" value={tCode} onChange={(e) => setTCode(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
              <input placeholder="LOINC (opt.)" value={tLoinc} onChange={(e) => setTLoinc(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            </div>
            <input required placeholder="Test Name" value={tName} onChange={(e) => setTName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            <div className="grid grid-cols-3 gap-2">
              <input required placeholder="Sample" value={tSample} onChange={(e) => setTSample(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
              <input placeholder="Unit" value={tUnit} onChange={(e) => setTUnit(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
              <input required type="number" min="0" placeholder="₹" value={tPrice} onChange={(e) => setTPrice(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <button type="submit" className="w-full rounded-lg bg-teal-700 px-3 py-2 text-sm font-medium text-white">Add Test</button>
          </form>
        )}

        {canManage && (
          <form
            className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void postJson(
                `/api/lab/orders/${rOrderId}/results`,
                {
                  ...(rNum !== "" ? { numericValue: Number(rNum) } : {}),
                  textValue: rText,
                  ...(rAmend ? { amendmentReason: rAmend } : {}),
                },
                "Immutable lab result recorded."
              );
            }}
          >
            <h2 className="text-sm font-semibold text-slate-900">Enter / Amend Result</h2>
            <select required value={rOrderId} onChange={(e) => setROrderId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm">
              <option value="">Select lab order…</option>
              {orders.filter((o) => o.status !== "CANCELLED").map((o) => (
                <option key={o.id} value={o.id}>{o.accessionNumber} — {o.test.code} ({o.patient.uhid})</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input type="number" step="any" placeholder="Numeric (opt.)" value={rNum} onChange={(e) => setRNum(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
              <input required placeholder="Result Text" value={rText} onChange={(e) => setRText(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            </div>
            <input placeholder="Amendment reason (required for v2+)" value={rAmend} onChange={(e) => setRAmend(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
            <button type="submit" className="w-full rounded-lg bg-teal-700 px-3 py-2 text-sm font-medium text-white">Save Result</button>
          </form>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
            <tr>
              <th className="px-4 py-3">Accession</th>
              <th className="px-4 py-3">Patient</th>
              <th className="px-4 py-3">Test / LOINC</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Latest Result</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {orders.map((o) => {
              const latest = o.results[0];
              return (
                <tr key={o.id}>
                  <td className="px-4 py-3 font-mono text-xs">{o.accessionNumber}</td>
                  <td className="px-4 py-3">{o.patient.fullName} <span className="block text-xs text-slate-500">{o.patient.uhid}</span></td>
                  <td className="px-4 py-3">{o.test.name} <span className="block text-xs text-slate-500">{o.test.code}{o.test.loincCode ? ` · LOINC ${o.test.loincCode}` : ""}</span></td>
                  <td className="px-4 py-3 text-xs font-semibold">{o.status}</td>
                  <td className="px-4 py-3 text-xs">
                    {latest ? (
                      <span className={latest.interpretation === "CRITICAL" ? "font-bold text-red-700" : latest.interpretation === "ABNORMAL" ? "font-semibold text-amber-700" : "text-emerald-700"}>
                        {latest.textValue} {latest.unit ?? ""} (v{latest.version} · {latest.interpretation})
                      </span>
                    ) : "Pending"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {canManage && o.status === "ORDERED" && (
                        <button onClick={() => void postJson(`/api/lab/orders/${o.id}/status`, { status: "COLLECTED" }, "Sample collected.")} className="rounded bg-slate-100 px-2 py-1 text-xs font-medium text-slate-800 hover:bg-slate-200">Collect</button>
                      )}
                      {canManage && o.status === "RESULTED" && (
                        <button onClick={() => void postJson(`/api/lab/orders/${o.id}/status`, { status: "VERIFIED" }, "Result verified.")} className="rounded bg-emerald-700 px-2 py-1 text-xs font-medium text-white">Verify</button>
                      )}
                      {canAckCritical && o.hasCriticalResult && !o.criticalAckedAt && (
                        <button
                          onClick={() => void postJson(`/api/lab/orders/${o.id}/ack-critical`, { criticalAckNote: ackNote.length >= 5 ? ackNote : "Clinician reviewed critical value" }, "Critical result acknowledged.")}
                          className="inline-flex items-center gap-1 rounded bg-red-700 px-2 py-1 text-xs font-medium text-white"
                        >
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Ack Critical
                        </button>
                      )}
                      <Link href={`/print/lab/${o.id}`} className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-xs font-medium text-teal-800 ring-1 ring-teal-200">
                        <Printer className="h-3 w-3" aria-hidden="true" /> Print
                      </Link>
                    </div>
                  </td>
                </tr>
              );
            })}
            {orders.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500"><FlaskConical className="mx-auto mb-1 h-5 w-5" aria-hidden="true" />No lab orders yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {canAckCritical && unackedCritical.length > 0 && (
        <input
          placeholder="Optional clinician acknowledgement note (min 5 chars) before clicking Ack Critical"
          value={ackNote}
          onChange={(e) => setAckNote(e.target.value)}
          className="w-full rounded-lg border border-red-200 bg-red-50/40 px-3 py-2 text-sm"
        />
      )}
    </div>
  );
}
