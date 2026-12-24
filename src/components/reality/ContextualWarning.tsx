import Link from "next/link";
import { AlertOctagon, Info, ShieldAlert } from "lucide-react";
import {
  WARNING_LEVEL_LABELS,
  type ContextualWarningSpec,
  type WarningLevel,
} from "@/lib/reality/capability-status";
import { findContextualWarningForPath } from "@/lib/reality/warning-registry";

const LEVEL_STYLES: Record<WarningLevel, string> = {
  L1_INFO: "border-slate-300 bg-slate-50 text-slate-900",
  L2_CAUTION: "border-amber-400 bg-amber-50 text-amber-950",
  L3_SAFETY_CRITICAL: "border-red-400 bg-red-50 text-red-950",
  L4_PROHIBITED_RELIANCE: "border-red-700 bg-red-950 text-red-50",
};

const LEVEL_BADGE_STYLES: Record<WarningLevel, string> = {
  L1_INFO: "bg-slate-200 text-slate-900",
  L2_CAUTION: "bg-amber-200 text-amber-950",
  L3_SAFETY_CRITICAL: "bg-red-200 text-red-950",
  L4_PROHIBITED_RELIANCE: "bg-yellow-300 text-slate-950",
};

export function ContextualWarning({
  spec,
  compact = false,
}: {
  spec: ContextualWarningSpec;
  compact?: boolean;
}) {
  const Icon =
    spec.level === "L4_PROHIBITED_RELIANCE" || spec.level === "L3_SAFETY_CRITICAL"
      ? AlertOctagon
      : spec.level === "L2_CAUTION"
        ? ShieldAlert
        : Info;

  return (
    <aside
      role="note"
      aria-label={`${WARNING_LEVEL_LABELS[spec.level]}: ${spec.title}`}
      className={`no-print rounded-xl border p-3 text-xs ${LEVEL_STYLES[spec.level]} ${compact ? "" : "shadow-sm"}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${LEVEL_BADGE_STYLES[spec.level]}`}
              >
                {WARNING_LEVEL_LABELS[spec.level]}
              </span>
              <span className="font-bold">{spec.title}</span>
            </div>
            <p className="mt-1 leading-relaxed">{spec.shortBanner}</p>
          </div>
        </div>
        <Link
          href="/transparency"
          className={`shrink-0 font-semibold underline underline-offset-2 ${
            spec.level === "L4_PROHIBITED_RELIANCE" ? "text-yellow-300" : ""
          }`}
        >
          View Reality Ledger
        </Link>
      </div>

      <details className="mt-2 border-t border-current/20 pt-2">
        <summary className="cursor-pointer font-semibold">
          What this does, what it does NOT do, consequences &amp; what to do instead
        </summary>
        <dl className="mt-2 grid gap-1.5 sm:grid-cols-2">
          <div>
            <dt className="font-bold">Intended purpose</dt>
            <dd>{spec.intendedUse}</dd>
          </div>
          <div>
            <dt className="font-bold">Actual behavior</dt>
            <dd>{spec.actualBehavior}</dd>
          </div>
          <div>
            <dt className="font-bold">Does NOT do</dt>
            <dd>{spec.doesNotDo}</dd>
          </div>
          <div>
            <dt className="font-bold">Possible consequences if misused</dt>
            <dd>{spec.consequences}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="font-bold">What you should do instead</dt>
            <dd>{spec.doInstead}</dd>
          </div>
        </dl>
      </details>
    </aside>
  );
}

export function PathContextualWarning({ pathname }: { pathname: string }) {
  const spec = findContextualWarningForPath(pathname);
  return <ContextualWarning spec={spec} compact />;
}
