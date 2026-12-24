"use client";

import { useEffect, useState } from "react";
import { HicSubNav } from "@/components/HicSubNav";
import { useDashboardUser } from "@/components/DashboardAuthProvider";

interface DietaryAssessment {
  id: string;
  dietaryPattern: string;
  foodAllergens: string[];
  notes: string;
  createdAt: string;
  patient: { uhid: string; fullName: string };
}

interface CarePlan {
  id: string;
  title: string;
  version: number;
  reviewStatus: string;
  requiresPhysReview: boolean;
  foodConflictAcked: boolean;
  patient: { uhid: string; fullName: string };
  items: Array<{ id: string; label: string; guidance: string }>;
}

interface PatientOpt {
  id: string;
  uhid: string;
  fullName: string;
}

export default function HicNutritionPage() {
  const user = useDashboardUser();
  const canWrite = user.role === "DOCTOR";
  const [assessments, setAssessments] = useState<DietaryAssessment[]>([]);
  const [plans, setPlans] = useState<CarePlan[]>([]);
  const [patients, setPatients] = useState<PatientOpt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Dietary assessment form
  const [daPatientId, setDaPatientId] = useState("");
  const [daPattern, setDaPattern] = useState("Vegetarian");
  const [daAllergens, setDaAllergens] = useState("");
  const [daRestrictions, setDaRestrictions] = useState("");
  const [daNotes, setDaNotes] = useState("");

  // Care plan form (multi-item builder)
  const [cpPatientId, setCpPatientId] = useState("");
  const [cpTitle, setCpTitle] = useState("");
  const [cpSummary, setCpSummary] = useState("");
  const [cpItems, setCpItems] = useState<Array<{ label: string; guidance: string }>>([
    { label: "", guidance: "" },
  ]);
  const [pendingFoodDigest, setPendingFoodDigest] = useState<string | null>(null);
  const [pendingPhysFlags, setPendingPhysFlags] = useState<string[] | null>(null);
  const [foodAckReason, setFoodAckReason] = useState("");

  async function refresh() {
    const [aRes, pRes] = await Promise.all([
      fetch("/api/hic/nutrition/assessments"),
      fetch("/api/hic/nutrition/plans?serviceCategory=NUTRITION_DIETETICS"),
    ]);
    const [aJson, pJson] = await Promise.all([aRes.json(), pRes.json()]);
    if (!aRes.ok) throw new Error(aJson?.error?.message ?? "Failed to load assessments");
    if (!pRes.ok) throw new Error(pJson?.error?.message ?? "Failed to load care plans");
    setAssessments(aJson.data?.assessments ?? []);
    setPlans(pJson.data?.plans ?? []);
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [aRes, pRes, ptRes] = await Promise.all([
          fetch("/api/hic/nutrition/assessments"),
          fetch("/api/hic/nutrition/plans?serviceCategory=NUTRITION_DIETETICS"),
          fetch("/api/patients?limit=50"),
        ]);
        const [aJson, pJson] = await Promise.all([aRes.json(), pRes.json()]);
        if (!aRes.ok) throw new Error(aJson?.error?.message ?? "Failed to load assessments");
        if (!pRes.ok) throw new Error(pJson?.error?.message ?? "Failed to load care plans");
        if (!active) return;
        setAssessments(aJson.data?.assessments ?? []);
        setPlans(pJson.data?.plans ?? []);
        if (ptRes.ok) {
          const ptJson = await ptRes.json();
          setPatients(ptJson.data?.patients ?? []);
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Failed to load nutrition module");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleCreateAssessment(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/nutrition/assessments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patientId: daPatientId,
        dietaryPattern: daPattern.trim(),
        foodAllergens: daAllergens.split(",").map((s) => s.trim()).filter(Boolean),
        restrictions: daRestrictions.split(",").map((s) => s.trim()).filter(Boolean),
        notes: daNotes.trim(),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to save dietary assessment");
      return;
    }
    setDaAllergens("");
    setDaRestrictions("");
    setDaNotes("");
    setMessage("Dietary assessment recorded.");
    await refresh();
  }

  async function submitCarePlan(withFoodAck: boolean, withPhysAck: boolean) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/nutrition/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patientId: cpPatientId,
        serviceCategory: "NUTRITION_DIETETICS",
        title: cpTitle.trim(),
        summary: cpSummary.trim(),
        items: cpItems
          .map((it) => ({ itemType: "DIET_GUIDANCE", label: it.label.trim(), guidance: it.guidance.trim() }))
          .filter((it) => it.label.length >= 2 && it.guidance.length >= 3),
        ...(withFoodAck && pendingFoodDigest
          ? { foodConflictAck: { acknowledged: true, reason: foodAckReason.trim(), digest: pendingFoodDigest } }
          : {}),
        ...(withPhysAck ? { physicianReviewAcknowledged: true } : {}),
      }),
    });
    const json = await res.json();
    if (res.status === 409 && json?.error?.code === "FOOD_ALLERGY_CONFLICT_REQUIRES_ACK") {
      setPendingFoodDigest(json.error.details?.digest ?? null);
      setError(json.error.message);
      return;
    }
    if (res.status === 409 && json?.error?.code === "PLAN_REQUIRES_PHYSICIAN_REVIEW") {
      setPendingPhysFlags(
        (json.error.details?.conflictFlags ?? []).map((f: { code: string }) => f.code)
      );
      setError(json.error.message);
      return;
    }
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to create care plan");
      return;
    }
    setPendingFoodDigest(null);
    setPendingPhysFlags(null);
    setFoodAckReason("");
    setCpTitle("");
    setCpSummary("");
    setCpItems([{ label: "", guidance: "" }]);
    setMessage("Append-only versioned nutrition care plan saved.");
    await refresh();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Nutrition &amp; Dietetics</h1>
        <p className="mt-1 text-sm text-slate-600">
          Dedicated food-allergen screening (`FOOD_ALLERGEN_SYNONYMS`), append-only versioned
          care plans, and cross-professional physician review flags (prescriptions unchanged).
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
            Dietary Assessments ({assessments.length})
          </h2>
          {assessments.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">
              No dietary assessments recorded. Create one via credentialed dietitian workflow.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {assessments.map((a) => (
                <li key={a.id} className="py-2.5">
                  <p className="font-medium text-slate-900">
                    {a.patient.uhid} — {a.dietaryPattern}
                  </p>
                  <p className="text-xs text-slate-500">
                    Allergens: {a.foodAllergens.length > 0 ? a.foodAllergens.join(", ") : "None listed"}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {canWrite && (
            <form onSubmit={(e) => void handleCreateAssessment(e)} className="mt-4 space-y-3 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold text-slate-800">New Dietary Assessment</h3>
              <div>
                <label htmlFor="nut-da-pat" className="block text-xs font-medium text-slate-700">Patient</label>
                <select
                  id="nut-da-pat"
                  required
                  value={daPatientId}
                  onChange={(e) => setDaPatientId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                >
                  <option value="">Select patient…</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>{p.uhid} · {p.fullName}</option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="nut-da-patn" className="block text-xs font-medium text-slate-700">Dietary Pattern</label>
                  <input id="nut-da-patn" required value={daPattern} onChange={(e) => setDaPattern(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
                </div>
                <div>
                  <label htmlFor="nut-da-alg" className="block text-xs font-medium text-slate-700">Food Allergens (CSV)</label>
                  <input id="nut-da-alg" placeholder="peanut, milk" value={daAllergens} onChange={(e) => setDaAllergens(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
                </div>
              </div>
              <div>
                <label htmlFor="nut-da-res" className="block text-xs font-medium text-slate-700">Restrictions (CSV)</label>
                <input id="nut-da-res" placeholder="low sodium" value={daRestrictions} onChange={(e) => setDaRestrictions(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="nut-da-notes" className="block text-xs font-medium text-slate-700">Assessment Notes</label>
                <textarea id="nut-da-notes" rows={2} required minLength={3} value={daNotes} onChange={(e) => setDaNotes(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <button type="submit" className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
                Save Assessment
              </button>
            </form>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Versioned Nutrition Care Plans ({plans.length})
          </h2>
          {plans.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">
              No care plans yet. Plans are strictly append-only and versioned.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {plans.map((p) => (
                <li key={p.id} className="py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">
                      {p.title} (v{p.version})
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {p.reviewStatus}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {p.patient.uhid} · {p.items.length} items
                    {p.foodConflictAcked ? " · Food-allergen ack recorded" : ""}
                    {p.requiresPhysReview ? " · Physician review required" : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {canWrite && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitCarePlan(false, false);
              }}
              className="mt-4 space-y-3 border-t border-slate-200 pt-4"
            >
              <h3 className="text-sm font-semibold text-slate-800">Create Care Plan</h3>
              <div>
                <label htmlFor="nut-cp-pat" className="block text-xs font-medium text-slate-700">Patient</label>
                <select id="nut-cp-pat" required value={cpPatientId} onChange={(e) => setCpPatientId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                  <option value="">Select patient…</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>{p.uhid} · {p.fullName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="nut-cp-title" className="block text-xs font-medium text-slate-700">Title</label>
                <input id="nut-cp-title" required minLength={3} value={cpTitle} onChange={(e) => setCpTitle(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="nut-cp-sum" className="block text-xs font-medium text-slate-700">Summary</label>
                <textarea id="nut-cp-sum" rows={2} required minLength={5} value={cpSummary} onChange={(e) => setCpSummary(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700">Plan Items ({cpItems.length})</span>
                  <button
                    type="button"
                    onClick={() => setCpItems((prev) => [...prev, { label: "", guidance: "" }])}
                    className="rounded bg-slate-100 px-2 py-1 text-xs font-medium text-slate-800 hover:bg-slate-200"
                  >
                    + Add Plan Item
                  </button>
                </div>
                {cpItems.map((it, idx) => (
                  <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
                    <input
                      aria-label={`Plan item ${idx + 1} label`}
                      required
                      minLength={2}
                      placeholder="Meal / Item label"
                      value={it.label}
                      onChange={(e) =>
                        setCpItems((prev) => prev.map((row, i) => (i === idx ? { ...row, label: e.target.value } : row)))
                      }
                      className="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                    />
                    <input
                      aria-label={`Plan item ${idx + 1} guidance`}
                      required
                      minLength={3}
                      placeholder="Guidance / portion"
                      value={it.guidance}
                      onChange={(e) =>
                        setCpItems((prev) => prev.map((row, i) => (i === idx ? { ...row, guidance: e.target.value } : row)))
                      }
                      className="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                    />
                    {cpItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setCpItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded border border-slate-200 px-2 text-xs text-slate-600 hover:bg-slate-50"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <button type="submit" className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
                Save Care Plan
              </button>

              {pendingFoodDigest && (
                <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
                  <p className="text-xs font-semibold text-amber-950">Food Allergen Conflict Acknowledgement Required</p>
                  <label htmlFor="nut-food-ack" className="block text-xs font-medium text-slate-700">Clinical Rationale (&gt;=8 chars)</label>
                  <input id="nut-food-ack" value={foodAckReason} onChange={(e) => setFoodAckReason(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm" />
                  <button
                    type="button"
                    onClick={() => void submitCarePlan(true, Boolean(pendingPhysFlags))}
                    className="rounded bg-amber-800 px-3 py-1 text-xs font-semibold text-white"
                  >
                    Acknowledge Food Alert &amp; Save
                  </button>
                </div>
              )}

              {pendingPhysFlags && (
                <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
                  <p className="text-xs font-semibold text-amber-950">
                    Medication Conflict Flagged ({pendingPhysFlags.join(", ")}) — Save as Pending Physician Review
                  </p>
                  <button
                    type="button"
                    onClick={() => void submitCarePlan(Boolean(pendingFoodDigest), true)}
                    className="rounded bg-amber-800 px-3 py-1 text-xs font-semibold text-white"
                  >
                    Acknowledge Flags &amp; Queue MD Review
                  </button>
                </div>
              )}
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
