"use client";

import { useEffect, useState } from "react";
import { HicSubNav } from "@/components/HicSubNav";
import { useDashboardUser } from "@/components/DashboardAuthProvider";

interface CarePlanReview {
  id: string;
  decision: string;
  reviewNotes: string;
  createdAt: string;
  reviewer: { name: string };
  carePlan: { title: string; version: number; serviceCategory: string };
}

interface CarePlanOpt {
  id: string;
  title: string;
  version: number;
}

interface StalledReferral {
  id: string;
  clinicalReason: string;
  createdAt: string;
  patient: { uhid: string; fullName: string };
  careService: { nameEn: string };
}

interface PreventiveSuggestion {
  ruleCode: string;
  recommendedCategory: string;
  reason: string;
}

export default function HicReviewsPage() {
  const user = useDashboardUser();
  const canReview = user.role === "DOCTOR";

  const [reviews, setReviews] = useState<CarePlanReview[]>([]);
  const [plans, setPlans] = useState<CarePlanOpt[]>([]);
  const [stalled, setStalled] = useState<StalledReferral[]>([]);
  const [patientId, setPatientId] = useState("");
  const [fhirPreview, setFhirPreview] = useState<string | null>(null);
  const [triggers, setTriggers] = useState<PreventiveSuggestion[]>([]);
  const [sedentary, setSedentary] = useState(false);
  const [mhRequested, setMhRequested] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Review submission form
  const [revPlanId, setRevPlanId] = useState("");
  const [revDecision, setRevDecision] = useState("APPROVED");
  const [revNotes, setRevNotes] = useState("");

  async function refreshReviews() {
    const rRes = await fetch("/api/hic/reviews");
    if (rRes.ok) {
      const rJson = await rRes.json();
      setReviews(rJson.data?.reviews ?? []);
    }
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [rRes, stRes, pRes] = await Promise.all([
          fetch("/api/hic/reviews"),
          fetch("/api/hic/reviews/stalled?hours=24"),
          fetch("/api/hic/nutrition/plans"),
        ]);
        const [rJson, stJson] = await Promise.all([rRes.json(), stRes.json()]);
        if (!active) return;
        if (rRes.ok) setReviews(rJson.data?.reviews ?? []);
        if (stRes.ok) setStalled(stJson.data?.stalled ?? []);
        if (pRes.ok) setPlans((await pRes.json()).data?.plans ?? []);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Failed to load reviews");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmitReview(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        carePlanId: revPlanId,
        decision: revDecision,
        reviewNotes: revNotes.trim(),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to record physician review");
      return;
    }
    setRevNotes("");
    setMessage("Append-only physician review recorded (prescriptions unchanged).");
    await refreshReviews();
  }

  async function handleCheckTriggers() {
    setError(null);
    setTriggers([]);
    const trimmed = patientId.trim();
    if (!trimmed) {
      setError("Enter a Patient ID first.");
      return;
    }
    const qs = new URLSearchParams({
      preventiveForPatientId: trimmed,
      sedentary: String(sedentary),
      mhScreenRequested: String(mhRequested),
    });
    const res = await fetch(`/api/hic/reviews?${qs.toString()}`);
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to evaluate preventive rules");
      return;
    }
    setTriggers(json.data?.preventiveTriggers ?? []);
    if ((json.data?.preventiveTriggers ?? []).length === 0) {
      setMessage("No deterministic preventive triggers fired for this patient.");
    }
  }

  async function handleFhirPreview() {
    setError(null);
    setFhirPreview(null);
    const trimmed = patientId.trim();
    if (!trimmed) {
      setError("Enter a Patient ID to generate a read-only FHIR R4 bundle preview.");
      return;
    }
    const res = await fetch(`/api/interoperability/fhir/patient/${encodeURIComponent(trimmed)}`);
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "FHIR R4 bundle export denied or failed");
      return;
    }
    setFhirPreview(JSON.stringify(json.data?.bundle, null, 2));
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Cross-Professional Reviews &amp; Read-Only FHIR R4 Export
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Tracks append-only physician reviews, referrals stalled &gt;24h, deterministic preventive
          triggers, and local read-only FHIR R4 Bundle generation (mental health notes strictly
          excluded; zero live ABDM calls).
        </p>
      </div>
      <HicSubNav />
      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {message && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          {message}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Care Plan Reviews ({reviews.length})
          </h2>
          {reviews.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No physician reviews recorded yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {reviews.map((r) => (
                <li key={r.id} className="py-2.5">
                  <p className="font-medium text-slate-900">
                    {r.carePlan.title} (v{r.carePlan.version}) — {r.decision}
                  </p>
                  <p className="text-xs text-slate-500">
                    {r.reviewer.name}: {r.reviewNotes}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {canReview && (
            <form onSubmit={(e) => void handleSubmitReview(e)} className="mt-4 space-y-3 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold text-slate-800">Submit Physician Review</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="rev-plan-id" className="block text-xs font-medium text-slate-700">Care Plan</label>
                  <select id="rev-plan-id" required value={revPlanId} onChange={(e) => setRevPlanId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                    <option value="">Select care plan…</option>
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>{p.title} (v{p.version})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="rev-decision" className="block text-xs font-medium text-slate-700">Decision</label>
                  <select id="rev-decision" value={revDecision} onChange={(e) => setRevDecision(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                    <option value="APPROVED">APPROVED</option>
                    <option value="CHANGES_REQUESTED">CHANGES_REQUESTED</option>
                    <option value="FLAGGED">FLAGGED</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="rev-notes" className="block text-xs font-medium text-slate-700">Review Notes</label>
                <textarea id="rev-notes" rows={2} required minLength={5} value={revNotes} onChange={(e) => setRevNotes(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <button type="submit" className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
                Record Review
              </button>
            </form>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Stalled Referrals &gt;24h ({stalled.length})
          </h2>
          {stalled.length === 0 ? (
            <p className="mt-3 text-sm text-emerald-700">Zero stalled referrals older than 24h.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {stalled.map((s) => (
                <li key={s.id} className="py-2.5">
                  <p className="font-medium text-slate-900">
                    {s.patient.uhid} — {s.careService.nameEn}
                  </p>
                  <p className="text-xs text-slate-500">{s.clinicalReason}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">
          Preventive Triggers &amp; Read-Only ABDM / FHIR R4 Bundle Preview (Local Only)
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Strict space-free UCUM units (`10*-1.Cel`, `10*-1.cm`, `mm[Hg]`, `/min`, `%`, `g`).
          Confidential MentalHealthNote bodies are excluded.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="fhir-pat-id" className="block text-xs font-medium text-slate-700">
              Patient ID
            </label>
            <input
              id="fhir-pat-id"
              type="text"
              value={patientId}
              onChange={(e) => setPatientId(e.target.value)}
              placeholder="Patient ID (cuid)"
              className="mt-1 w-72 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
            />
          </div>
          <label htmlFor="prev-sedentary" className="inline-flex items-center gap-1.5 pb-1.5 text-xs text-slate-700">
            <input id="prev-sedentary" type="checkbox" checked={sedentary} onChange={(e) => setSedentary(e.target.checked)} />
            Sedentary flag
          </label>
          <label htmlFor="prev-mh" className="inline-flex items-center gap-1.5 pb-1.5 text-xs text-slate-700">
            <input id="prev-mh" type="checkbox" checked={mhRequested} onChange={(e) => setMhRequested(e.target.checked)} />
            MH screen requested
          </label>
          <button
            type="button"
            onClick={() => void handleCheckTriggers()}
            className="rounded-md border border-teal-700 px-3 py-1.5 text-sm font-semibold text-teal-800 hover:bg-teal-50"
          >
            Evaluate Preventive Rules
          </button>
          <button
            type="button"
            onClick={() => void handleFhirPreview()}
            className="rounded-md bg-teal-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            Generate FHIR R4 Bundle
          </button>
        </div>

        {triggers.length > 0 && (
          <ul className="mt-3 space-y-1.5 rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-950">
            {triggers.map((t) => (
              <li key={t.ruleCode}>
                <strong>{t.ruleCode}</strong> → {t.recommendedCategory}: {t.reason}
              </li>
            ))}
          </ul>
        )}

        {fhirPreview && (
          <pre className="mt-4 max-h-96 overflow-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-100">
            {fhirPreview}
          </pre>
        )}
      </section>
    </div>
  );
}
