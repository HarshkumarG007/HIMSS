"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { apiFetch, isAbortError } from "@/lib/client-api";
import { formatInr } from "@/lib/format";

interface OperationsIntelligenceData {
  windowDays: number;
  waitTime: { sampleCount: number; avgMinutes: number | null; p90Minutes: number | null };
  appointments: {
    total: number;
    completed: number;
    cancelled: number;
    noShowTokens: number;
    completionRatePct: number | null;
    noShowRatePct: number | null;
  };
  beds: { occupiedBeds: number; totalBeds: number; occupancyRatePct: number | null };
  avgLengthOfStayHours: number | null;
  receivablesAgingPaise: {
    current0To30Paise: number;
    days31To60Paise: number;
    days61To90Paise: number;
    over90DaysPaise: number;
    totalOutstandingPaise: number;
    openBillCount: number;
  };
  stalledReferralsCount: number;
  deferredMetrics: Array<{ metric: string; reason: string }>;
}

export function OperationsIntelligencePanel() {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [data, setData] = useState<OperationsIntelligenceData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    apiFetch<{ intelligence: OperationsIntelligenceData }>(
      `/api/reports/intelligence?days=${days}`,
      { signal: controller.signal }
    )
      .then((res) => {
        if (active) {
          setData(res.intelligence);
          setError(null);
        }
      })
      .catch((err) => {
        if (active && !isAbortError(err)) {
          setError(err instanceof Error ? err.message : "Failed to load operational metrics");
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [days]);

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Hospital Operations Intelligence (Aggregated, Zero PHI)
          </h2>
          <p className="text-xs text-slate-600">
            Tenant-scoped operational metrics computed directly from PostgreSQL 18.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Reporting window">
          {([7, 30, 90] as const).map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setDays(w)}
              className={`rounded border px-2.5 py-1 text-xs font-medium ${
                days === w
                  ? "border-teal-700 bg-teal-700 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {w}d
            </button>
          ))}
          <a
            href={`/api/reports/intelligence?days=${days}&format=csv`}
            download={`hospitalos-ops-intelligence-${days}d-demo.csv`}
            className="inline-flex items-center gap-1 rounded border border-teal-700 bg-white px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export Zero-PHI CSV
          </a>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </p>
      )}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">Avg / p90 Wait Time</p>
              <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                {data.waitTime.avgMinutes !== null
                  ? `${data.waitTime.avgMinutes}m / ${data.waitTime.p90Minutes}m`
                  : "No calls yet"}
              </p>
              <p className="text-[11px] text-slate-500">n = {data.waitTime.sampleCount}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">No-Show Rate</p>
              <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                {data.appointments.noShowRatePct !== null
                  ? `${data.appointments.noShowRatePct}%`
                  : "—"}
              </p>
              <p className="text-[11px] text-slate-500">
                {data.appointments.noShowTokens} no-show token(s)
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">Bed Occupancy</p>
              <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                {data.beds.occupancyRatePct !== null ? `${data.beds.occupancyRatePct}%` : "—"}
              </p>
              <p className="text-[11px] text-slate-500">
                {data.beds.occupiedBeds} / {data.beds.totalBeds} beds
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">Avg Length of Stay</p>
              <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                {data.avgLengthOfStayHours !== null ? `${data.avgLengthOfStayHours}h` : "—"}
              </p>
              <p className="text-[11px] text-slate-500">Discharged stays ({days}d)</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">Stalled HIC Referrals</p>
              <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                {data.stalledReferralsCount}
              </p>
              <p className="text-[11px] text-slate-500">Open &gt;24h</p>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 p-3 text-xs">
            <p className="font-semibold text-slate-800">
              Receivables Aging ({data.receivablesAgingPaise.openBillCount} open bill(s) · Total{" "}
              {formatInr(data.receivablesAgingPaise.totalOutstandingPaise)})
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-4">
              <div>
                <span className="text-slate-500">0–30d: </span>
                <span className="font-mono font-semibold">
                  {formatInr(data.receivablesAgingPaise.current0To30Paise)}
                </span>
              </div>
              <div>
                <span className="text-slate-500">31–60d: </span>
                <span className="font-mono font-semibold">
                  {formatInr(data.receivablesAgingPaise.days31To60Paise)}
                </span>
              </div>
              <div>
                <span className="text-slate-500">61–90d: </span>
                <span className="font-mono font-semibold">
                  {formatInr(data.receivablesAgingPaise.days61To90Paise)}
                </span>
              </div>
              <div>
                <span className="text-slate-500">&gt;90d: </span>
                <span className="font-mono font-semibold">
                  {formatInr(data.receivablesAgingPaise.over90DaysPaise)}
                </span>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
