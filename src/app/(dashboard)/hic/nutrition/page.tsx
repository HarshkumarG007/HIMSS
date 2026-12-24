"use client";

import { useEffect, useState } from "react";
import { HicSubNav } from "@/components/HicSubNav";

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

export default function HicNutritionPage() {
  const [assessments, setAssessments] = useState<DietaryAssessment[]>([]);
  const [plans, setPlans] = useState<CarePlan[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [aRes, pRes] = await Promise.all([
          fetch("/api/hic/nutrition/assessments"),
          fetch("/api/hic/nutrition/plans?serviceCategory=NUTRITION_DIETETICS"),
        ]);
        const [aJson, pJson] = await Promise.all([aRes.json(), pRes.json()]);
        if (!aRes.ok) throw new Error(aJson?.error?.message ?? "Failed to load assessments");
        setAssessments(aJson.data?.assessments ?? []);
        setPlans(pJson.data?.plans ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load nutrition module");
      }
    })();
  }, []);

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
        </section>
      </div>
    </div>
  );
}
