"use client";

import { useEffect, useState } from "react";
import { HicSubNav } from "@/components/HicSubNav";

interface PhysioAssessment {
  id: string;
  serviceCategory: string;
  conditionFlags: string[];
  proposedInterventions: string[];
  contraindicationAcked: boolean;
  patient: { uhid: string; fullName: string };
}

interface GroupSession {
  id: string;
  title: string;
  serviceCategory: string;
  status: string;
  scheduledAt: string;
  maxAttendees: number;
  doctor: { name: string };
  attendees: Array<{ id: string; checkedInAt: string | null }>;
}

export default function HicWellnessPage() {
  const [assessments, setAssessments] = useState<PhysioAssessment[]>([]);
  const [sessions, setSessions] = useState<GroupSession[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [aRes, sRes] = await Promise.all([
          fetch("/api/hic/wellness/assessments"),
          fetch("/api/hic/wellness/group-sessions"),
        ]);
        const [aJson, sJson] = await Promise.all([aRes.json(), sRes.json()]);
        if (!aRes.ok) throw new Error(aJson?.error?.message ?? "Failed to load assessments");
        setAssessments(aJson.data?.assessments ?? []);
        setSessions(sJson.data?.sessions ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load wellness module");
      }
    })();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Yoga Therapy, Naturopathy &amp; Physiotherapy
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Deterministic condition-flag contraindication screening and group sessions using
          opaque SHA-256 hashed QR check-in passes with roster locking.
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
            Contraindication-Screened Assessments ({assessments.length})
          </h2>
          {assessments.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No assessments recorded yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {assessments.map((a) => (
                <li key={a.id} className="py-2.5">
                  <p className="font-medium text-slate-900">
                    {a.patient.uhid} — {a.serviceCategory}
                  </p>
                  <p className="text-xs text-slate-500">
                    Flags: {a.conditionFlags.join(", ") || "None"} · Interventions:{" "}
                    {a.proposedInterventions.join(", ")}
                    {a.contraindicationAcked ? " · Ack recorded" : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Group Therapy Sessions ({sessions.length})
          </h2>
          {sessions.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No group sessions scheduled yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {sessions.map((s) => (
                <li key={s.id} className="py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{s.title}</span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {s.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {s.doctor.name} · {s.attendees.filter((a) => a.checkedInAt).length}/
                    {s.attendees.length} checked in (cap {s.maxAttendees})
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
