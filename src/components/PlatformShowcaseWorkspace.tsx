"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, Lock, Play, ShieldCheck } from "lucide-react";

interface ShowcaseModuleMeta {
  key: string;
  gapId: string;
  featureKey: string;
  title: string;
  subtitle: string;
  stageLabel: string;
  candidateMigration: string;
  statusTag: string;
  pitchProblem: string;
  pitchSolution: string;
  measurableMetric: string;
  safeguardsAndRisks: string;
  investorUnlock: string;
  externalBlockers: string[];
}

interface CatalogPayload {
  principal: { id: string; displayName: string; role: string };
  sampleHl7Message: string;
  modules: ShowcaseModuleMeta[];
}

const DEFAULT_PRESETS: Record<string, Record<string, unknown>> = {
  emar: {
    outcome: "ADMINISTERED",
    orderActive: true,
    patientIdVerified: true,
    uhidOrDobVerified: true,
    medicationName: "Human Regular Insulin 10 IU",
    documentedAllergies: ["Penicillin"],
    routeMatchesOrder: true,
    doseMatchesOrder: true,
    timeWindowValid: true,
    highAlertDrug: true,
    primaryNurseId: "nurse_a_synth",
    verifierNurseId: "nurse_b_synth",
    exceptionReason: "",
    offlineAttempt: false,
  },
  lis: { minutesSinceFlagged: 18, acknowledged: false, slaTargetMinutes: 15 },
  pharmacy: {
    batchRecallLocked: false,
    expired: false,
    quantitySent: 20,
    quantityReceived: 18,
    openingBalance: 10,
    dispensedControlledQty: 2,
    scheduleClass: "X",
    pharmacistId: "pharm_1_synth",
    witnessId: "pharm_2_synth",
  },
  "ed-triage": { surgeMode: true, surgeExtraBeds: 25, caseALifeThreat: false, caseASpo2: 86, overrideLevelC: 0 },
  ncd: { hba1cThreshold: 8.0, sbpThreshold: 140, overdueDays: 90 },
  "resource-exchange": { requiredBloodGroup: "O-", minIcuBeds: 1, maxStaleMinutes: 30, partnerAAgeMin: 12 },
  protocols: { query: "", includeSuperseded: true },
  integrations: {
    abdmStep: "CONSENT_GRANTED",
    webhookTamperTest: false,
    dltTemplateRegistered: false,
    turnConfigured: false,
    rmpVerified: false,
    grievanceDaysOpen: 2,
    caregiverProxyExpired: false,
  },
};

export function PlatformShowcaseWorkspace() {
  const [catalog, setCatalog] = useState<CatalogPayload | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeKey, setActiveKey] = useState("emar");
  const [params, setParams] = useState<Record<string, unknown>>(DEFAULT_PRESETS.emar);
  const [hl7Draft, setHl7Draft] = useState("");
  const [simResult, setSimResult] = useState<unknown>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/platform/showcase", { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setAuthError(
            json?.error?.message ??
              "PLATFORM_OWNER authentication required. Hospital staff and public visitors are denied."
          );
          return;
        }
        const data = json.data as CatalogPayload;
        setCatalog(data);
        setHl7Draft(data.sampleHl7Message);
      })
      .catch(() => {
        if (active) setAuthError("Unable to verify PLATFORM_OWNER session.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function selectModule(key: string) {
    setActiveKey(key);
    setParams({ ...(DEFAULT_PRESETS[key] ?? {}) });
    setSimResult(null);
    setSimError(null);
  }

  async function runSimulation(overridePayload?: Record<string, unknown>) {
    setRunning(true);
    setSimError(null);
    try {
      const payload = overridePayload ?? (activeKey === "lis" ? { ...params, hl7Message: hl7Draft } : params);
      const res = await fetch(`/api/platform/showcase/${encodeURIComponent(activeKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSimError(json?.error?.message ?? "Simulation request rejected.");
        setSimResult(null);
        return;
      }
      setSimResult(json.data);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : "Network error running sandbox simulation.");
    } finally {
      setRunning(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl p-6 text-sm text-slate-600">
        Verifying isolated PLATFORM_OWNER session…
      </div>
    );
  }

  if (authError || !catalog) {
    return (
      <main className="mx-auto max-w-xl p-6">
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 shadow-sm">
          <div className="flex items-center gap-2 text-red-900">
            <Lock className="h-5 w-5 shrink-0" aria-hidden="true" />
            <h1 className="text-lg font-bold">Owner-Only Pitch Showcase Locked</h1>
          </div>
          <p className="mt-2 text-sm text-red-800">{authError}</p>
          <p className="mt-2 text-xs text-red-700">
            Hospital ADMIN, clinical staff, PRIVACY_OFFICER, and public accounts cannot access this surface.
          </p>
          <Link
            href="/platform-admin"
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Sign in at Platform Admin
          </Link>
        </div>
      </main>
    );
  }

  const activeModule = catalog.modules.find((m) => m.key === activeKey) ?? catalog.modules[0];

  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <div
        role="region"
        aria-label="Pitch sandbox disclosure banner"
        className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            OWNER-ONLY PITCH SANDBOX · SYNTHETIC FIXTURES · NOT LIVE / NOT CLINICALLY VALIDATED
          </p>
          <Link
            href="/platform-admin"
            className="inline-flex items-center gap-1 rounded border border-amber-400 bg-white px-2.5 py-1 font-medium text-amber-950 hover:bg-amber-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Governance Console
          </Link>
        </div>
        <p className="mt-1">
          Signed in as <strong>{catalog.principal.displayName}</strong> ({catalog.principal.role}) · Zero database reads/writes · Zero patient records (PHI) · Migration #53+ (eMAR) remains UNAUTHORIZED · Production verdict: <strong>FAIL / HARD RELEASE HOLD</strong>.
        </p>
      </div>

      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          HospitalOS 3.0 — Stakeholder Pitch Showcase (GAP-01..GAP-08)
        </h1>
        <p className="text-sm text-slate-600">
          Executable deterministic prototypes for every pending, gated, and externally blocked roadmap capability — strictly locked to PLATFORM_OWNER.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Pitch modules">
        {catalog.modules.map((mod) => (
          <button
            key={mod.key}
            role="tab"
            type="button"
            aria-selected={activeKey === mod.key}
            onClick={() => selectModule(mod.key)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              activeKey === mod.key
                ? "border-teal-700 bg-teal-700 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {mod.gapId}: {mod.key}
          </button>
        ))}
      </div>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <article className="min-w-0 space-y-3 break-words rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm lg:col-span-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
              {activeModule.gapId}
            </span>
            <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-950">
              {activeModule.statusTag}
            </span>
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-700">
              {activeModule.candidateMigration}
            </span>
          </div>
          <h2 className="text-lg font-bold text-slate-900">{activeModule.title}</h2>
          <p className="text-slate-600">{activeModule.subtitle}</p>
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <p><strong>Problem:</strong> {activeModule.pitchProblem}</p>
            <p><strong>Solution:</strong> {activeModule.pitchSolution}</p>
            <p><strong>Pilot Metric:</strong> {activeModule.measurableMetric}</p>
            <p><strong>Safeguards:</strong> {activeModule.safeguardsAndRisks}</p>
            <p className="rounded-lg bg-teal-50 p-2.5 text-teal-950">
              <strong>What Investment Unlocks:</strong> {activeModule.investorUnlock}
            </p>
            <div>
              <p className="font-semibold text-slate-800">External Blockers Required Before Production:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600">
                {activeModule.externalBlockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          </div>
        </article>

        <article className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex min-w-0 flex-wrap items-center gap-1.5 [overflow-wrap:anywhere] text-sm font-semibold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Interactive Deterministic Engine ({activeModule.stageLabel})
            </h3>
            <button
              type="button"
              disabled={running}
              onClick={() => void runSimulation()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {running ? "Running…" : "Run Simulation"}
            </button>
          </div>

          {activeKey === "emar" && (
            <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.emar })} className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-emerald-900">Preset: Valid Dual-Witness</button>
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.emar, patientIdVerified: false })} className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-red-900">Block: Wrong Patient (CH-19)</button>
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.emar, medicationName: "Amoxicillin / Penicillin", highAlertDrug: false })} className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-red-900">Block: Allergy Conflict</button>
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.emar, verifierNurseId: "nurse_a_synth" })} className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-red-900">Block: Same Nurse Witness (CH-20)</button>
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.emar, offlineAttempt: true })} className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-red-900">Block: Offline Write</button>
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.emar, outcome: "OMITTED", exceptionReason: "" })} className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-red-900">Block: Silent Omission (CH-21)</button>
            </div>
          )}

          {activeKey === "lis" && (
            <div className="space-y-2 text-xs">
              <label htmlFor="hl7-oru-input" className="block font-medium text-slate-700">
                Synthetic HL7 v2 ORU^R01 Message (Read-Only Preview Parser)
                <textarea
                  id="hl7-oru-input"
                  name="hl7Message"
                  value={hl7Draft}
                  onChange={(e) => setHl7Draft(e.target.value)}
                  rows={5}
                  className="mt-1 w-full rounded border border-slate-300 p-2 font-mono text-[11px]"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void runSimulation({ minutesSinceFlagged: 5, acknowledged: false, hl7Message: hl7Draft })} className="rounded border border-slate-300 px-2.5 py-1">SLA: 5m (Tier 1)</button>
                <button type="button" onClick={() => void runSimulation({ minutesSinceFlagged: 18, acknowledged: false, hl7Message: hl7Draft })} className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1">SLA: 18m (Tier 2 Breach)</button>
                <button type="button" onClick={() => void runSimulation({ minutesSinceFlagged: 35, acknowledged: false, hl7Message: hl7Draft })} className="rounded border border-red-300 bg-red-50 px-2.5 py-1">SLA: 35m (Tier 3 HoD)</button>
              </div>
            </div>
          )}

          {activeKey === "pharmacy" && (
            <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.pharmacy, quantityReceived: 20 })} className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1">Valid Transfer + Dual Sign</button>
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.pharmacy, batchRecallLocked: true })} className="rounded border border-red-300 bg-red-50 px-2.5 py-1">Block: Recalled Lot</button>
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.pharmacy, quantityReceived: 17 })} className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1">Flag: Short Receipt (-3)</button>
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.pharmacy, witnessId: "pharm_1_synth" })} className="rounded border border-red-300 bg-red-50 px-2.5 py-1">Block: Single Schedule X Sign</button>
            </div>
          )}

          {activeKey === "ed-triage" && (
            <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" onClick={() => void runSimulation({ surgeMode: false, caseASpo2: 86 })} className="rounded border border-slate-300 px-2.5 py-1">Normal ED Queue</button>
              <button type="button" onClick={() => void runSimulation({ surgeMode: true, surgeExtraBeds: 25, caseASpo2: 86, overrideLevelC: 2 })} className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1">Mass-Casualty Surge + Override</button>
            </div>
          )}

          {activeKey === "ncd" && (
            <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" onClick={() => void runSimulation({ hba1cThreshold: 8.0, sbpThreshold: 140, overdueDays: 90 })} className="rounded border border-slate-300 px-2.5 py-1">Default Cohort (90d)</button>
              <button type="button" onClick={() => void runSimulation({ hba1cThreshold: 7.0, sbpThreshold: 130, overdueDays: 60 })} className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1">Stricter Thresholds (60d)</button>
            </div>
          )}

          {activeKey === "resource-exchange" && (
            <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" onClick={() => void runSimulation({ requiredBloodGroup: "O-", partnerAAgeMin: 12 })} className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1">Fresh O- ICU Match</button>
              <button type="button" onClick={() => void runSimulation({ requiredBloodGroup: "O-", partnerAAgeMin: 45 })} className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1">Test Stale Feed Guard (45m)</button>
            </div>
          )}

          {activeKey === "protocols" && (
            <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" onClick={() => void runSimulation({ query: "", includeSuperseded: false })} className="rounded border border-slate-300 px-2.5 py-1">Active Only (Shows Expired Banner)</button>
              <button type="button" onClick={() => void runSimulation({ query: "sepsis", includeSuperseded: true })} className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1">Sepsis v1 → v2 Lineage</button>
            </div>
          )}

          {activeKey === "integrations" && (
            <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.integrations, webhookTamperTest: false })} className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1">Valid HMAC Webhook</button>
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.integrations, webhookTamperTest: true })} className="rounded border border-red-300 bg-red-50 px-2.5 py-1">Reject Tampered Signature</button>
              <button type="button" onClick={() => void runSimulation({ ...DEFAULT_PRESETS.integrations, abdmStep: "CONSENT_REVOKED", grievanceDaysOpen: 10, caregiverProxyExpired: true })} className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1">Revoked Consent + SLA Breach</button>
            </div>
          )}

          {simError && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              {simError}
            </div>
          )}

          <pre className="max-h-96 w-full min-w-0 max-w-full overflow-auto rounded-xl border border-slate-200 bg-slate-950 p-4 text-[11px] text-emerald-200">
            {simResult
              ? JSON.stringify(simResult, null, 2)
              : "// Click a preset or Run Simulation to execute the deterministic pitch engine."}
          </pre>
        </article>
      </section>
    </main>
  );
}
