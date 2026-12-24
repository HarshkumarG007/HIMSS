"use client";

import { useEffect, useState } from "react";
import { HicSubNav } from "@/components/HicSubNav";

interface WellnessAssessment {
  id: string;
  instrumentCode: string;
  instrumentVersion: string;
  totalScore: number;
  screeningBand: string;
  disclaimer: string;
  patient: { uhid: string; fullName: string };
}

interface MentalHealthNoteSummary {
  id: string;
  patientId: string;
  contentSha256: string;
  crisisFlag: boolean;
  escalationOutcome: string | null;
  createdAt: string;
}

export default function HicMentalHealthPage() {
  const [assessments, setAssessments] = useState<WellnessAssessment[]>([]);
  const [notes, setNotes] = useState<MentalHealthNoteSummary[]>([]);
  const [noteAccessDenied, setNoteAccessDenied] = useState(false);

  useEffect(() => {
    void (async () => {
      const aRes = await fetch("/api/hic/mental-health/assessments");
      if (aRes.ok) {
        const aJson = await aRes.json();
        setAssessments(aJson.data?.assessments ?? []);
      }
      const nRes = await fetch("/api/hic/mental-health/notes");
      if (nRes.status === 403) {
        setNoteAccessDenied(true);
      } else if (nRes.ok) {
        const nJson = await nRes.json();
        setNotes(nJson.data?.notes ?? []);
      }
    })();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Confidential Mental Health &amp; Emotional Wellness
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Protected by restrictive PostgreSQL RLS: only the assigned treating practitioner or
          holders of an active, unexpired break-glass grant can read note bodies. No standing
          administrator SELECT access exists.
        </p>
      </div>
      <HicSubNav />

      <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4 text-xs text-indigo-950">
        <strong>Privacy &amp; Copyright Safeguard (CH-16, CH-17):</strong> Audit logs store
        note IDs and SHA-256 content hashes only (zero note text). Screening instruments store
        code, version, total score, and band only — zero copyrighted PHQ-9/GAD-7 item wording.
        Screening band, not diagnosis.
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Confidential Clinical Notes ({notes.length})
          </h2>
          {noteAccessDenied ? (
            <p className="mt-3 rounded-md bg-slate-50 p-3 text-sm text-slate-700">
              Access restricted (403). Your role does not hold standing read access to
              confidential mental health note bodies.
            </p>
          ) : notes.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">
              No confidential notes visible under your active treating/grant context.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {notes.map((n) => (
                <li key={n.id} className="py-2.5">
                  <p className="font-mono text-xs text-slate-700">
                    ID {n.id} · SHA-256 {n.contentSha256.slice(0, 12)}…
                  </p>
                  <p className="text-xs text-slate-500">
                    {n.crisisFlag ? `Crisis escalated: ${n.escalationOutcome}` : "Routine note"}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Wellness Screening Bands ({assessments.length})
          </h2>
          {assessments.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No screening scores recorded yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {assessments.map((a) => (
                <li key={a.id} className="py-2.5">
                  <p className="font-medium text-slate-900">
                    {a.patient.uhid} — {a.instrumentCode} v{a.instrumentVersion}: {a.totalScore} (
                    {a.screeningBand})
                  </p>
                  <p className="text-xs text-slate-500">{a.disclaimer}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
