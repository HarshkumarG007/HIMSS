"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertOctagon, ArrowUpRight, Info, ShieldAlert } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { StatusBadge } from "./StatusBadge";

interface ActionItem {
  id: string;
  severity: "CRITICAL" | "WARNING" | "INFO";
  category: string;
  title: string;
  count: number;
  dataSource: string;
  observedAt: string;
  confidenceBand: string;
  uncertaintyNote: string;
  recommendedHumanAction: string;
  ownerDepartment: string;
  drillDownHref?: string;
}

export function ActionBoardPanel() {
  const [items, setItems] = useState<ActionItem[]>([]);
  const [totalActionable, setTotalActionable] = useState(0);
  const [disclaimer, setDisclaimer] = useState("");

  useEffect(() => {
    let active = true;
    apiFetch<{ items: ActionItem[]; totalActionable: number; disclaimer: string }>("/api/operations/action-board")
      .then((res) => {
        if (!active) return;
        setItems(res.items);
        setTotalActionable(res.totalActionable);
        setDisclaimer(res.disclaimer);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">
          Proactive Hospital Action Board ({totalActionable} actionable · Zero-PHI)
        </h2>
        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
          Source + Uncertainty + Human Owner · No Autonomous Writes
        </span>
      </div>
      {disclaimer && <p className="mt-1 text-xs text-slate-500">{disclaimer}</p>}
      {items.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">No active operational bottlenecks detected in this facility right now.</p>
      ) : (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {items.map((item) => (
            <article key={item.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  {item.severity === "CRITICAL" ? (
                    <AlertOctagon className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
                  ) : item.severity === "WARNING" ? (
                    <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                  ) : (
                    <Info className="h-4 w-4 text-sky-700 shrink-0" aria-hidden="true" />
                  )}
                  <span>{item.title} ({item.count})</span>
                </div>
                <StatusBadge status={item.severity} />
              </div>
              <p className="mt-1.5 text-slate-800"><strong>Recommended Action:</strong> {item.recommendedHumanAction}</p>
              <p className="mt-1 text-slate-600"><strong>Owner:</strong> {item.ownerDepartment} · <strong>Confidence:</strong> {item.confidenceBand}</p>
              <p className="mt-0.5 text-slate-500"><strong>Source:</strong> {item.dataSource}</p>
              <p className="mt-0.5 text-slate-500"><strong>Uncertainty:</strong> {item.uncertaintyNote}</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-[10px] text-slate-400">Observed: {item.observedAt}</p>
                {item.drillDownHref && (
                  <Link
                    href={item.drillDownHref}
                    className="inline-flex items-center gap-1 rounded border border-teal-700 px-2 py-0.5 text-[11px] font-medium text-teal-800 hover:bg-teal-50"
                  >
                    Open Workspace
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
