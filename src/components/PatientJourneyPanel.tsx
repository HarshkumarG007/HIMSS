"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock, Search, ShieldCheck } from "lucide-react";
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
  redactedCategories?: string[];
  mentalHealthNotesExcluded: boolean;
  availableStages?: string[];
  totalCount?: number;
  eventCount: number;
  limit?: number;
  offset?: number;
  hasMore?: boolean;
  events: JourneyEvent[];
}

export function PatientJourneyPanel({ patientId }: { patientId: string }) {
  const [data, setData] = useState<JourneyResponse | null>(null);
  const [events, setEvents] = useState<JourneyEvent[]>([]);
  const [selectedStage, setSelectedStage] = useState<string>("ALL");
  const [searchText, setSearchText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const filterKey = `${patientId}|${selectedStage}|${searchText.trim()}`;
  const loading = loadedKey !== filterKey;

  const fetchPage = useCallback(
    (offset: number) => {
      const qs = new URLSearchParams({ limit: "30", offset: String(offset) });
      if (selectedStage !== "ALL") qs.set("stage", selectedStage);
      if (searchText.trim()) qs.set("q", searchText.trim());
      return apiFetch<JourneyResponse>(
        `/api/patients/${patientId}/journey?${qs.toString()}`
      );
    },
    [patientId, selectedStage, searchText]
  );

  useEffect(() => {
    let active = true;
    fetchPage(0)
      .then((res) => {
        if (!active) return;
        setData(res);
        setEvents(res.events);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Unable to load patient journey.");
      })
      .finally(() => {
        if (active) setLoadedKey(filterKey);
      });
    return () => {
      active = false;
    };
  }, [fetchPage, filterKey]);

  async function handleLoadMore() {
    if (!data?.hasMore || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await fetchPage(events.length);
      setData(res);
      setEvents((prev) => [...prev, ...res.events]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load more events.");
    } finally {
      setLoadingMore(false);
    }
  }

  const stageOptions = ["ALL", ...(data?.availableStages ?? [])];

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">
            Unified Patient Journey Timeline {data ? `(${data.totalCount ?? data.eventCount})` : ""}
          </h2>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
          <ShieldCheck className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
          Mental health notes excluded
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Filter timeline events..."
            aria-label="Filter timeline events"
            className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-2.5 text-xs"
          />
        </div>
        {stageOptions.length > 1 && (
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter timeline by stage">
            {stageOptions.slice(0, 10).map((stage) => (
              <button
                key={stage}
                type="button"
                onClick={() => setSelectedStage(stage)}
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  selectedStage === stage
                    ? "border-teal-700 bg-teal-700 text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {stage}
              </button>
            ))}
            {stageOptions.length > 10 && (
              <select
                value={selectedStage}
                onChange={(e) => setSelectedStage(e.target.value)}
                aria-label="More timeline stages"
                className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[10px] text-slate-700"
              >
                {stageOptions.map((stage) => (
                  <option key={stage} value={stage}>
                    {stage}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>

      {loading && <p className="mt-3 text-sm text-slate-500">Loading chronological timeline...</p>}
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      {data && data.clinicalRedacted && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Clinical free-text stages are redacted for your role
          {data.redactedCategories && data.redactedCategories.length > 0
            ? `: ${data.redactedCategories.join(", ")}.`
            : "."}
        </p>
      )}
      {!loading && data && events.length === 0 && (
        <p className="mt-3 text-sm text-slate-500">No journey events match the current filters.</p>
      )}
      {events.length > 0 && (
        <>
          <ol className="mt-4 space-y-2.5 border-l-2 border-slate-200 pl-4">
            {events.map((ev) => (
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
          {data?.hasMore && (
            <div className="mt-3">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
                className="rounded-lg border border-teal-700 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-50"
              >
                {loadingMore ? "Loading..." : `Load more (${(data.totalCount ?? events.length) - events.length} remaining)`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
