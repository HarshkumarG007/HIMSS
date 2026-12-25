"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Languages,
  Search,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { useDashboardUser } from "./DashboardAuthProvider";
import { StatusBadge } from "./StatusBadge";

interface ProviderStatus {
  mode: string;
  modelLabel: string;
  externalCloudEgressAllowed: false;
  demoExternalDispatchBlocked: boolean;
  localOllamaConfigured: boolean;
  localOllamaWarning?: string;
}

interface DraftRow {
  id: string;
  patientId: string | null;
  engineKind: string;
  providerMode: string;
  modelLabel: string;
  inputSha256: string;
  redactionCount: number;
  confidenceBand: string;
  reviewStatus: string;
  clinicianNote: string | null;
  createdAt: string;
  requestedBy: { name: string; role: string };
  reviewedBy: { name: string; role: string } | null;
}

interface SoapResult {
  reviewRecordId: string | null;
  deidentification: { redactionCount: number; redactionCategories: Record<string, number>; inputSha256: string };
  soap: {
    subjective: string[];
    objective: string[];
    extractedVitals: Record<string, string | undefined>;
    assessmentDraft: string[];
    planDraft: string[];
    missingSafetyChecks: string[];
    disclaimer: string;
  };
}

interface CodeSuggestion {
  entry: { system: string; code: string; display: string; category: string };
  score: number;
  matchedTokens: string[];
}

interface EarlyWarningResult {
  aggregateScore: number;
  riskBand: string;
  recommendedReviewCadence: string;
  components: Array<{ parameter: string; valueLabel: string; points: number; note: string }>;
  disclaimer: string;
}

interface OpsForecastResult {
  windowDays: number;
  queueLoadForecast: { expected: number | null; low: number | null; high: number | null; sampleSize: number; note: string };
  observedWaitMinutes: { avgMinutes: number | null; p90Minutes: number | null; sampleCount: number };
  stockoutForecast: Array<{ medicationId: string; genericName: string; onHandQty: number; estimatedDaysOfCover: number | null; riskTier: string }>;
  labTatRisk: { riskBand: string; ratioToTarget: number | null; rationale: string };
}

type TabKey = "clinical" | "ews" | "ops" | "reviews";

export function AiStudioWorkspace() {
  const { role } = useDashboardUser();
  const canClinical = ["DOCTOR", "NURSE", "PHARMACIST", "LAB_TECH"].includes(role);
  const canOps = ["ADMIN", "RECEPTION", "BILLING_CLERK", "DOCTOR"].includes(role);

  const [tab, setTab] = useState<TabKey>(canClinical ? "clinical" : "ops");
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [reviews, setReviews] = useState<DraftRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // SOAP + Coding + Handout states
  const [rawNote, setRawNote] = useState("Patient reports fever and dry cough for 3 days. BP 138/86, SpO2 95%, Temp 100.8 F, HR 96. Suspect viral URI. Advise rest and paracetamol PRN.");
  const [soapRes, setSoapRes] = useState<SoapResult | null>(null);
  const [codeQuery, setCodeQuery] = useState("fever sugar bp");
  const [codeRes, setCodeRes] = useState<CodeSuggestion[]>([]);
  const [handoutLang, setHandoutLang] = useState<"EN" | "HI" | "MR" | "BN" | "TA">("HI");
  const [handoutText, setHandoutText] = useState("Drink plenty of fluids, take prescribed medicines after food, and monitor temperature twice daily.");
  const [handoutPreview, setHandoutPreview] = useState<string | null>(null);

  // Early Warning calculator states
  const [rr, setRr] = useState("18");
  const [spo2, setSpo2] = useState("96");
  const [sbp, setSbp] = useState("122");
  const [hr, setHr] = useState("84");
  const [tempT, setTempT] = useState("372");
  const [gcs, setGcs] = useState("15");
  const [ewsRes, setEwsRes] = useState<EarlyWarningResult | null>(null);

  // Ops forecast + NL query
  const [forecast, setForecast] = useState<OpsForecastResult | null>(null);
  const [nlQuery, setNlQuery] = useState("show bed occupancy and wait time last 7 days");
  const [nlResult, setNlResult] = useState<{ intent: string; explanation: string; result: unknown } | null>(null);

  // Review note per draft
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const loadDrafts = useCallback(() => {
    apiFetch<{ reviews: DraftRow[]; providerStatus: ProviderStatus }>("/api/ai/drafts")
      .then((res) => {
        setReviews(res.reviews);
        setProviderStatus(res.providerStatus);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadDrafts();
  }, [loadDrafts]);

  async function handleSoap() {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<SoapResult>("/api/ai/soap-draft", {
        method: "POST",
        body: JSON.stringify({ rawNoteText: rawNote, persistDraft: true }),
      });
      setSoapRes(res);
      setNotice("Draft SOAP generated locally (not saved to any patient chart). Review required.");
      loadDrafts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run SOAP draft assistant.");
    }
  }

  async function handleCodeSearch() {
    setError(null);
    try {
      const res = await apiFetch<{ suggestions: CodeSuggestion[] }>("/api/ai/code-assist", {
        method: "POST",
        body: JSON.stringify({ query: codeQuery, limit: 5, persistDraft: false }),
      });
      setCodeRes(res.suggestions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Code assist failed.");
    }
  }

  async function handleHandout() {
    setError(null);
    try {
      const res = await apiFetch<{ handout: { bodyText: string } }>("/api/ai/handout", {
        method: "POST",
        body: JSON.stringify({
          language: handoutLang,
          careInstructions: handoutText,
          followUpDays: 5,
          persistDraft: true,
        }),
      });
      setHandoutPreview(res.handout.bodyText);
      loadDrafts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Handout draft failed.");
    }
  }

  async function handleEws() {
    setError(null);
    try {
      const res = await apiFetch<EarlyWarningResult>("/api/ai/early-warning", {
        method: "POST",
        body: JSON.stringify({
          respRatePerMin: rr ? Number(rr) : null,
          spo2Pct: spo2 ? Number(spo2) : null,
          systolicMmHg: sbp ? Number(sbp) : null,
          heartRateBpm: hr ? Number(hr) : null,
          tempCelsiusTenths: tempT ? Number(tempT) : null,
          gcsScore: gcs ? Number(gcs) : null,
        }),
      });
      setEwsRes(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Early Warning calculation failed.");
    }
  }

  async function handleForecast() {
    setError(null);
    try {
      const res = await apiFetch<OpsForecastResult>("/api/ai/ops-forecast?days=30");
      setForecast(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Forecast load failed.");
    }
  }

  async function handleNlQuery() {
    setError(null);
    try {
      const res = await apiFetch<{ parsed: { intent: string; explanation: string }; result: unknown }>(
        "/api/ai/ops-query",
        { method: "POST", body: JSON.stringify({ query: nlQuery }) }
      );
      setNlResult({ intent: res.parsed.intent, explanation: res.parsed.explanation, result: res.result });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Query routing failed.");
    }
  }

  async function handleDecision(id: string, decision: "ACCEPTED_EDITED" | "REJECTED") {
    const note = (reviewNotes[id] ?? "").trim();
    if (note.length < 5) {
      setError("Enter a clinician review note (>= 5 characters) before recording a decision.");
      return;
    }
    setError(null);
    try {
      await apiFetch(`/api/ai/drafts/${id}/review`, {
        method: "POST",
        body: JSON.stringify({ decision, clinicianNote: note }),
      });
      setNotice(`Draft marked ${decision}.`);
      loadDrafts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save draft review.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
            <Bot className="h-6 w-6 text-teal-700" aria-hidden="true" />
            Local AI &amp; Decision-Support Studio
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Air-gapped, ₹0 deterministic NLP/statistical engines with optional loopback-only Ollama.
            Zero external cloud PHI egress, zero MHCA psychotherapy-note ingestion, mandatory clinician review.
          </p>
        </div>
        {providerStatus && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <p className="font-semibold text-slate-900">Provider: {providerStatus.mode}</p>
            <p className="font-mono text-[11px]">{providerStatus.modelLabel}</p>
            <p className="mt-0.5 text-emerald-700">External Cloud Egress: BLOCKED</p>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p>
            <strong>CDSCO MDSW Boundary:</strong> Outputs on this screen are unvalidated prototype
            drafts and screening scores only — NOT autonomous diagnosis, prescriptions, dosing orders,
            or certified Medical Device Software. Mental-health psychotherapy notes are hard-blocked.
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
        {canClinical && (
          <button
            type="button"
            onClick={() => setTab("clinical")}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "clinical" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}
          >
            Clinical Drafts &amp; Coding
          </button>
        )}
        {canClinical && (
          <button
            type="button"
            onClick={() => setTab("ews")}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "ews" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}
          >
            Early Warning Score
          </button>
        )}
        {canOps && (
          <button
            type="button"
            onClick={() => setTab("ops")}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "ops" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}
          >
            Ops Forecast &amp; NL Query
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab("reviews")}
          className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "reviews" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}
        >
          Draft Review Queue ({reviews.length})
        </button>
      </div>

      {tab === "clinical" && canClinical && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">1. Draft SOAP Structurer &amp; De-ID Gate</h2>
            <p className="mt-1 text-xs text-slate-600">
              Strips synthetic phones, emails, UHIDs, PANs, Aadhaar/ABHA-shaped IDs before structuring.
            </p>
            <textarea
              rows={5}
              value={rawNote}
              onChange={(e) => setRawNote(e.target.value)}
              className="mt-3 w-full rounded-lg border border-slate-300 p-3 text-sm"
              aria-label="Synthetic clinical note text"
            />
            <button
              type="button"
              onClick={handleSoap}
              className="mt-3 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
            >
              Generate Draft SOAP
            </button>
            {soapRes && (
              <div className="mt-4 space-y-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-800">
                <p className="font-semibold">
                  Redactions applied: {soapRes.deidentification.redactionCount} · SHA-256:{" "}
                  <span className="font-mono">{soapRes.deidentification.inputSha256.slice(0, 12)}...</span>
                </p>
                <p><strong>S:</strong> {soapRes.soap.subjective.join(" ") || "—"}</p>
                <p><strong>O:</strong> {soapRes.soap.objective.join(" ") || "—"}</p>
                <p><strong>Vitals:</strong> {JSON.stringify(soapRes.soap.extractedVitals)}</p>
                <p><strong>A (draft):</strong> {soapRes.soap.assessmentDraft.join(" ") || "—"}</p>
                <p><strong>P (draft):</strong> {soapRes.soap.planDraft.join(" ") || "—"}</p>
                {soapRes.soap.missingSafetyChecks.length > 0 && (
                  <ul className="list-disc pl-5 text-amber-800">
                    {soapRes.soap.missingSafetyChecks.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          <div className="space-y-6">
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
                <Search className="h-4 w-4 text-teal-700" aria-hidden="true" />
                2. Terminology Code Ranker (Starter Set)
              </h2>
              <div className="mt-3 flex gap-2">
                <input
                  value={codeQuery}
                  onChange={(e) => setCodeQuery(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  placeholder="e.g. fever sugar bp cough"
                  aria-label="Clinical terminology search"
                />
                <button
                  type="button"
                  onClick={handleCodeSearch}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900"
                >
                  Rank
                </button>
              </div>
              {codeRes.length > 0 && (
                <ul className="mt-3 space-y-2 text-xs">
                  {codeRes.map((s) => (
                    <li key={`${s.entry.system}-${s.entry.code}`} className="rounded-lg border border-slate-200 p-2.5">
                      <span className="font-mono font-semibold text-teal-800">{s.entry.system}:{s.entry.code}</span>{" "}
                      — {s.entry.display}{" "}
                      <span className="text-slate-500">(score {s.score})</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
                <Languages className="h-4 w-4 text-teal-700" aria-hidden="true" />
                3. Multilingual Patient Handout Draft
              </h2>
              <div className="mt-3 flex gap-2">
                <select
                  value={handoutLang}
                  onChange={(e) => setHandoutLang(e.target.value as "EN" | "HI" | "MR" | "BN" | "TA")}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  aria-label="Handout language"
                >
                  <option value="EN">English</option>
                  <option value="HI">Hindi</option>
                  <option value="MR">Marathi</option>
                  <option value="BN">Bengali</option>
                  <option value="TA">Tamil</option>
                </select>
                <button
                  type="button"
                  onClick={handleHandout}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
                >
                  Build Draft
                </button>
              </div>
              <textarea
                rows={3}
                value={handoutText}
                onChange={(e) => setHandoutText(e.target.value)}
                className="mt-2 w-full rounded-lg border border-slate-300 p-2.5 text-sm"
                aria-label="Patient instruction draft"
              />
              {handoutPreview && (
                <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-sans text-xs text-slate-800">
                  {handoutPreview}
                </pre>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === "ews" && canClinical && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Activity className="h-4 w-4 text-teal-700" aria-hidden="true" />
            NEWS2-Inspired Physiological Early Warning Screening
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <label className="text-xs text-slate-700">RR (/min)<input value={rr} onChange={(e) => setRr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" /></label>
            <label className="text-xs text-slate-700">SpO2 (%)<input value={spo2} onChange={(e) => setSpo2(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" /></label>
            <label className="text-xs text-slate-700">SBP (mmHg)<input value={sbp} onChange={(e) => setSbp(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" /></label>
            <label className="text-xs text-slate-700">HR (/min)<input value={hr} onChange={(e) => setHr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" /></label>
            <label className="text-xs text-slate-700">Temp (0.1 C)<input value={tempT} onChange={(e) => setTempT(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" /></label>
            <label className="text-xs text-slate-700">GCS (3-15)<input value={gcs} onChange={(e) => setGcs(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" /></label>
          </div>
          <button
            type="button"
            onClick={handleEws}
            className="mt-4 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
          >
            Compute Screening Score
          </button>
          {ewsRes && (
            <div className="mt-4 space-y-3 rounded-lg bg-slate-50 p-4 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-lg font-bold text-slate-900">Aggregate: {ewsRes.aggregateScore}</span>
                <StatusBadge status={ewsRes.riskBand} />
              </div>
              <p className="font-medium text-slate-800">{ewsRes.recommendedReviewCadence}</p>
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {ewsRes.components.map((c) => (
                  <li key={c.parameter} className="rounded border border-slate-200 bg-white p-2">
                    <p className="font-semibold">{c.parameter}: {c.valueLabel}</p>
                    <p className="text-slate-600">{c.points} pt(s) — {c.note}</p>
                  </li>
                ))}
              </ul>
              <p className="text-amber-900">{ewsRes.disclaimer}</p>
            </div>
          )}
        </section>
      )}

      {tab === "ops" && canOps && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <TrendingUp className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Zero-PHI EWMA Load, Pharmacy &amp; Lab TAT Forecast
            </h2>
            <button
              type="button"
              onClick={handleForecast}
              className="mt-3 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
            >
              Run 30-Day Forecast
            </button>
            {forecast && (
              <div className="mt-4 space-y-3 text-xs text-slate-800">
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="font-semibold">Daily OPD Token Load (EWMA)</p>
                  <p>Expected: {forecast.queueLoadForecast.expected ?? "—"} (range {forecast.queueLoadForecast.low ?? "—"}–{forecast.queueLoadForecast.high ?? "—"})</p>
                  <p className="text-slate-500">{forecast.queueLoadForecast.note}</p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="font-semibold">Lab TAT Breach Risk: {forecast.labTatRisk.riskBand}</p>
                  <p>{forecast.labTatRisk.rationale}</p>
                </div>
                {forecast.stockoutForecast.length > 0 && (
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="font-semibold">Lowest Stock Cover (Pharmacy)</p>
                    <ul className="mt-1 space-y-1">
                      {forecast.stockoutForecast.slice(0, 6).map((s) => (
                        <li key={s.medicationId}>
                          {s.genericName}: {s.onHandQty} on hand · {s.estimatedDaysOfCover ?? "∞"} days ({s.riskTier})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Allow-Listed NL Operations Query Router</h2>
            <p className="mt-1 text-xs text-slate-600">
              Maps text strictly to pre-approved aggregate intents — zero raw SQL generated or executed.
            </p>
            <div className="mt-3 flex gap-2">
              <input
                value={nlQuery}
                onChange={(e) => setNlQuery(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                aria-label="Operational query"
              />
              <button
                type="button"
                onClick={handleNlQuery}
                className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900"
              >
                Query
              </button>
            </div>
            {nlResult && (
              <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs">
                <p className="font-semibold text-teal-800">Intent: {nlResult.intent}</p>
                <p className="mt-0.5 text-slate-600">{nlResult.explanation}</p>
                <pre className="mt-2 overflow-x-auto rounded bg-white p-2 font-mono text-[11px]">
                  {JSON.stringify(nlResult.result, null, 2)}
                </pre>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "reviews" && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <ClipboardCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
            AI Draft Human-in-the-Loop Audit Queue
          </h2>
          {reviews.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No AI drafts logged yet in this facility.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {reviews.map((r) => (
                <div key={r.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900">{r.engineKind}</span> ·{" "}
                      <span className="font-mono text-slate-600">{r.modelLabel}</span> ·{" "}
                      Redactions: {r.redactionCount}
                    </div>
                    <StatusBadge status={r.reviewStatus} />
                  </div>
                  <p className="mt-1 text-slate-500">
                    Requested by {r.requestedBy.name} ({r.requestedBy.role}) · SHA-256:{" "}
                    <span className="font-mono">{r.inputSha256.slice(0, 12)}...</span>
                  </p>
                  {r.reviewStatus === "PENDING_REVIEW" && canClinical ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <input
                        value={reviewNotes[r.id] ?? ""}
                        onChange={(e) => setReviewNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                        placeholder="Clinician review note (>= 5 chars)"
                        className="flex-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleDecision(r.id, "ACCEPTED_EDITED")}
                        className="rounded bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-800"
                      >
                        Accept (Edited)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecision(r.id, "REJECTED")}
                        className="rounded bg-red-700 px-3 py-1.5 font-medium text-white hover:bg-red-800"
                      >
                        Reject
                      </button>
                    </div>
                  ) : (
                    r.clinicianNote && (
                      <p className="mt-1.5 rounded bg-slate-50 px-2.5 py-1.5 text-slate-700">
                        Decision note: {r.clinicianNote}
                      </p>
                    )
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
