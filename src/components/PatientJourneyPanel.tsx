"use client";

import { useEffect, useState } from "react";
import { Clock, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { formatDateTime } from "@/lib/format";
import { StatusBadge } from "./StatusBadge";

interface JourneyEvent {
  id: string;
  stage: string;
  occurredAt: string;
  title: string;
  status: string;
  summary: string;
}

interface JourneyResponse {
  clinicalRedacted: boolean;
  mentalHealthNotesExcluded: boolean;
  eventCount: number;
  events: JourneyEvent[];
}

export function PatientJourneyPanel({ patientId }: { patientId: string }) {
  const [data, setData] = useState<JourneyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    apiFetch<JourneyResponse>(`/api/patients/${patientId}/journey`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Unable to load patient journey.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [patientId]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">
            Unified Patient Journey Timeline {data ? `(${data.eventCount})` : ""}
          </h2>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
          <ShieldCheck className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
          Mental health notes excluded
        </span>
      </div>

      {loading && <p className="mt-3 text-sm text-slate-500">Loading chronological timeline...</p>}
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      {data && data.clinicalRedacted && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Clinical free-text stages are redacted for your role.
        </p>
      )}
      {data && data.events.length === 0 && (
        <p className="mt-3 text-sm text-slate-500">No journey events recorded yet.</p>
      )}
      {data && data.events.length > 0 && (
        <ol className="mt-4 space-y-2.5 border-l-2 border-slate-200 pl-4">
          {data.events.slice(0, 30).map((ev) => (
            <li key={ev.id} className="relative rounded-lg border border-slate-100 bg-slate-50/70 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-teal-800">
                    {ev.stage}
                  </span>
                  <span className="font-semibold text-slate-900">{ev.title}</span>
                </div>
                <StatusBadge status={ev.status} />
              </div>
              <p className="mt-1 text-slate-600">{ev.summary}</p>
              <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                {formatDateTime(ev.occurredAt)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
