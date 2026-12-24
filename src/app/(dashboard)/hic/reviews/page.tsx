"use client";

import { useEffect, useState } from "react";
import { HicSubNav } from "@/components/HicSubNav";

interface CarePlanReview {
  id: string;
  decision: string;
  reviewNotes: string;
  createdAt: string;
  reviewer: { name: string };
  carePlan: { title: string; version: number; serviceCategory: string };
}

interface StalledReferral {
  id: string;
  clinicalReason: string;
  createdAt: string;
  patient: { uhid: string; fullName: string };
  careService: { nameEn: string };
}

export default function HicReviewsPage() {
  const [reviews, setReviews] = useState<CarePlanReview[]>([]);
  const [stalled, setStalled] = useState<StalledReferral[]>([]);
  const [patientId, setPatientId] = useState("");
  const [fhirPreview, setFhirPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [rRes, stRes] = await Promise.all([
          fetch("/api/hic/reviews"),
          fetch("/api/hic/reviews/stalled?hours=24"),
        ]);
        const [rJson, stJson] = await Promise.all([rRes.json(), stRes.json()]);
        if (rRes.ok) setReviews(rJson.data?.reviews ?? []);
        if (stRes.ok) setStalled(stJson.data?.stalled ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load reviews");
      }
    })();
  }, []);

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
          Tracks append-only physician reviews, referrals stalled &gt;24h, and local read-only
          FHIR R4 Bundle generation (mental health notes strictly excluded; zero live ABDM calls).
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
          Read-Only ABDM / FHIR R4 Bundle Preview (Local Only)
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Strict space-free UCUM units (`10*-1.Cel`, `0.1.cm`, `mm[Hg]`, `/min`, `%`, `g`).
          Confidential MentalHealthNote bodies are excluded.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            type="text"
            value={patientId}
            onChange={(e) => setPatientId(e.target.value)}
            placeholder="Patient ID (cuid)"
            className="w-72 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
          />
          <button
            type="button"
            onClick={() => void handleFhirPreview()}
            className="rounded-md bg-teal-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            Generate FHIR R4 Bundle
          </button>
        </div>
        {fhirPreview && (
          <pre className="mt-4 max-h-96 overflow-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-100">
            {fhirPreview}
          </pre>
        )}
      </section>
    </div>
  );
}
