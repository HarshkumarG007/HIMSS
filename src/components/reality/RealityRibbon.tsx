import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { APP_BRAND_NAME, RIBBON_TEXT } from "@/lib/reality/demo-enforcement";

export function RealityRibbon() {
  return (
    <div
      role="region"
      aria-label="Demonstration mode disclosure banner"
      className="reality-ribbon no-print px-3 py-1.5 text-center text-xs font-medium"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 font-bold tracking-wide">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{APP_BRAND_NAME}:</span>
          <span className="font-semibold">{RIBBON_TEXT}</span>
        </span>
        <span className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5 text-[11px]">
          <Link href="/transparency">Reality Ledger</Link>
          <span aria-hidden="true">·</span>
          <Link href="/known-limitations">Known Limitations</Link>
          <span aria-hidden="true">·</span>
          <Link href="/security">Security</Link>
          <span aria-hidden="true">·</span>
          <Link href="/legal">Legal Drafts</Link>
        </span>
      </div>
    </div>
  );
}
