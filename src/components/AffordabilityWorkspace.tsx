"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, HandCoins, Pill, Search, ShieldAlert } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { useDashboardUser } from "./DashboardAuthProvider";
import { formatDateTime, formatInr } from "@/lib/format";
import { StatusBadge } from "./StatusBadge";

interface EstimateRow {
  id: string;
  estimateNumber: string;
  title: string;
  tariffAssumptionVersion: string;
  tariffSourceNote: string;
  estimatedSubtotalPaise: number;
  estimatedGstPaise: number;
  estimatedTotalPaise: number;
  createdAt: string;
  patient: { id: string; uhid: string; fullName: string };
}

interface AssistanceRow {
  id: string;
  applicationNumber: string;
  schemeName: string;
  schemeVerificationStatus: string;
  screeningSource: string;
  status: string;
  estimatedPaise: number;
  requestedPaise: number;
  approvedPaise: number;
  disbursedPaise: number;
  version: number;
  patient: { id: string; uhid: string; fullName: string };
}

interface SchemeCandidate {
  schemeCode: string;
  schemeName: string;
  verificationStatus: string;
  officialPortalUrl: string;
  sourceNote: string;
  rationale: string;
  screenedAt: string;
}

interface GenericRow {
  medicationId: string;
  code: string;
  genericName: string;
  brandName: string | null;
  dosageForm: string;
  strength: string;
  mrpPaise: number;
  mrpProvenance: string;
  onHandQty: number;
  inStock: boolean;
  stockFreshnessAt: string;
  stockAgeMinutes: number;
}

type TabKey = "assistance" | "estimates" | "generics";

export function AffordabilityWorkspace() {
  const { role } = useDashboardUser();
  const canAfford = ["ADMIN", "RECEPTION", "BILLING_CLERK"].includes(role);
  const canPharmacy = ["ADMIN", "DOCTOR", "NURSE", "PHARMACIST"].includes(role);
  const [tab, setTab] = useState<TabKey>(canAfford ? "assistance" : "generics");

  const [estimates, setEstimates] = useState<EstimateRow[]>([]);
  const [apps, setApps] = useState<AssistanceRow[]>([]);
  const [candidates, setCandidates] = useState<SchemeCandidate[]>([]);
  const [generics, setGenerics] = useState<GenericRow[]>([]);
  const [genQuery, setGenQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [estPatientId, setEstPatientId] = useState("");
  const [estTitle, setEstTitle] = useState("Surgical Package Estimate (Synthetic)");
  const [estPricePaise, setEstPricePaise] = useState("500000");

  const [astPatientId, setAstPatientId] = useState("");
  const [astScheme, setAstScheme] = useState("AB-PMJAY");
  const [astRequestedPaise, setAstRequestedPaise] = useState("500000");
  const [bplCard, setBplCard] = useState(true);
  const [inpatient, setInpatient] = useState(true);

  const loadData = useCallback(() => {
    if (canAfford) {
      apiFetch<{ estimates: EstimateRow[] }>("/api/billing/estimate")
        .then((res) => setEstimates(res.estimates))
        .catch(() => {});
      apiFetch<{ applications: AssistanceRow[] }>("/api/billing/assistance")
        .then((res) => setApps(res.applications))
        .catch(() => {});
    }
    if (canPharmacy) {
      apiFetch<{ items: GenericRow[] }>(`/api/pharmacy/affordability?q=${encodeURIComponent(genQuery)}`)
        .then((res) => setGenerics(res.items))
        .catch(() => {});
    }
  }, [canAfford, canPharmacy, genQuery]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleScreen() {
    setError(null);
    try {
      const res = await apiFetch<{ candidates: SchemeCandidate[] }>("/api/affordability/scheme-screen", {
        method: "POST",
        body: JSON.stringify({ hasRationOrBplCard: bplCard, requiresInpatientCare: inpatient }),
      });
      setCandidates(res.candidates);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Informational scheme screen failed.");
    }
  }

  async function handleCreateApp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch("/api/billing/assistance", {
        method: "POST",
        body: JSON.stringify({
          patientId: astPatientId.trim(),
          schemeName: astScheme.trim(),
          estimatedPaise: Number(astRequestedPaise),
          requestedPaise: Number(astRequestedPaise),
          screeningSource: "HospitalOS informational rule screen — verify officially at beneficiary.nha.gov.in",
        }),
      });
      setNotice("Assistance application created (EXTERNAL_VERIFICATION_REQUIRED; approved=0, disbursed=0).");
      loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create assistance application.");
    }
  }

  async function handleCreateEstimate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch("/api/billing/estimate", {
        method: "POST",
        body: JSON.stringify({
          patientId: estPatientId.trim(),
          title: estTitle.trim(),
          tariffAssumptionVersion: "demo-tariff-v1",
          tariffSourceNote: "Illustrative facility tariff assumption — NOT a binding quote.",
          lineItems: [
            { label: "Estimated Care Package", quantity: 1, unitPricePaise: Number(estPricePaise), gstRateBps: 0 },
          ],
        }),
      });
      setNotice("Versioned integer-paise cost estimate created.");
      loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create estimate.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <HandCoins className="h-6 w-6 text-teal-700" aria-hidden="true" />
          Affordability, Assistance &amp; Generic Finder
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Integer-paise estimates, separate requested / approved / disbursed subsidy states, informational
          PM-JAY screening, and hospital generic-ingredient stock with MRP provenance.
        </p>
      </div>

      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p>
            <strong>ZERO Official Government API Connection:</strong> Scheme screening always returns{" "}
            <span className="font-mono">EXTERNAL_VERIFICATION_REQUIRED</span> — verify eligibility at{" "}
            <span className="font-mono">beneficiary.nha.gov.in</span>. Generic finder never auto-substitutes prescriptions.
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {canAfford && (
          <button type="button" onClick={() => setTab("assistance")} className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "assistance" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>
            Assistance &amp; Scheme Screen ({apps.length})
          </button>
        )}
        {canAfford && (
          <button type="button" onClick={() => setTab("estimates")} className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "estimates" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>
            Cost Estimates ({estimates.length})
          </button>
        )}
        {canPharmacy && (
          <button type="button" onClick={() => setTab("generics")} className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "generics" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>
            Generic Medicine Finder ({generics.length})
          </button>
        )}
      </div>

      {tab === "assistance" && canAfford && (
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Informational Scheme Pre-Screener</h2>
            <div className="mt-2 flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={bplCard} onChange={(e) => setBplCard(e.target.checked)} />Ration / BPL card indicated</label>
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={inpatient} onChange={(e) => setInpatient(e.target.checked)} />Inpatient admission anticipated</label>
              <button type="button" onClick={handleScreen} className="rounded-lg bg-slate-800 px-3.5 py-1.5 font-medium text-white">Run Informational Screen</button>
            </div>
            {candidates.length > 0 && (
              <ul className="mt-3 space-y-2">
                {candidates.map((c) => (
                  <li key={c.schemeCode} className="rounded border border-slate-200 bg-slate-50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{c.schemeName}</span>
                      <StatusBadge status={c.verificationStatus} />
                    </div>
                    <p className="mt-1 text-slate-700">{c.rationale}</p>
                    <p className="mt-0.5 text-slate-500">Source: {c.sourceNote} · Screened {formatDateTime(c.screenedAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <form onSubmit={handleCreateApp} className="rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">New Assistance Application</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-4">
              <input required value={astPatientId} onChange={(e) => setAstPatientId(e.target.value)} placeholder="Patient ID" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required value={astScheme} onChange={(e) => setAstScheme(e.target.value)} placeholder="Scheme (e.g. AB-PMJAY)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required type="number" min={1} value={astRequestedPaise} onChange={(e) => setAstRequestedPaise(e.target.value)} placeholder="Requested paise" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <button type="submit" className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white">Create Application</button>
            </div>
          </form>

          <div className="space-y-2 text-xs">
            {apps.map((a) => (
              <div key={a.id} className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    {a.applicationNumber} · {a.patient.fullName} ({a.patient.uhid}) · {a.schemeName} (v{a.version})
                  </span>
                  <div className="flex gap-1.5">
                    <StatusBadge status={a.schemeVerificationStatus} />
                    <StatusBadge status={a.status} />
                  </div>
                </div>
                <p className="mt-1 tabular-nums text-slate-700">
                  Requested {formatInr(a.requestedPaise)} · Approved {formatInr(a.approvedPaise)} · Disbursed {formatInr(a.disbursedPaise)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "estimates" && canAfford && (
        <div className="space-y-4">
          <form onSubmit={handleCreateEstimate} className="rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Create Versioned Treatment Cost Estimate</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-4">
              <input required value={estPatientId} onChange={(e) => setEstPatientId(e.target.value)} placeholder="Patient ID" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required value={estTitle} onChange={(e) => setEstTitle(e.target.value)} placeholder="Estimate Title" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required type="number" min={0} value={estPricePaise} onChange={(e) => setEstPricePaise(e.target.value)} placeholder="Unit price (paise)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <button type="submit" className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white">Save Estimate</button>
            </div>
          </form>
          <div className="space-y-2 text-xs">
            {estimates.map((e) => (
              <div key={e.id} className="rounded-lg border border-slate-200 bg-white p-3">
                <p className="font-semibold text-slate-900">{e.estimateNumber} · {e.title} — {e.patient.fullName}</p>
                <p className="mt-0.5 tabular-nums text-slate-700">Total Estimate: {formatInr(e.estimatedTotalPaise)} (Tariff v: {e.tariffAssumptionVersion})</p>
                <p className="text-slate-500">{e.tariffSourceNote}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "generics" && canPharmacy && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
          <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
            <Pill className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Hospital Generic-Ingredient Stock &amp; MRP Finder
          </h2>
          <div className="mt-3 flex gap-2">
            <input value={genQuery} onChange={(e) => setGenQuery(e.target.value)} placeholder="Search generic name, brand, or code" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <button type="button" onClick={loadData} className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white">
              <Search className="h-4 w-4" aria-hidden="true" />
              Search
            </button>
          </div>
          <div className="mt-4 space-y-2">
            {generics.map((g) => (
              <div key={g.medicationId} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-3">
                <div>
                  <p className="font-semibold text-slate-900">{g.genericName} {g.strength} ({g.dosageForm})</p>
                  <p className="text-slate-600">MRP {formatInr(g.mrpPaise)} ({g.mrpProvenance}) · Freshness: {g.stockAgeMinutes}m ago · Never auto-substituted</p>
                </div>
                <StatusBadge status={g.inStock ? `IN_STOCK (${g.onHandQty})` : "OUT_OF_STOCK"} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
