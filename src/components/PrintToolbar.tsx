"use client";

import Link from "next/link";
import { ArrowLeft, Printer } from "lucide-react";

interface PrintToolbarProps {
  backHref: string;
  backLabel: string;
  title: string;
}

export function PrintToolbar({ backHref, backLabel, title }: PrintToolbarProps) {
  return (
    <div className="no-print mx-auto mb-4 flex max-w-4xl flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-300 bg-white px-4 py-3 shadow-sm">
      <div className="flex items-center gap-3">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {backLabel}
        </Link>
        <span className="text-sm font-semibold text-slate-900">{title}</span>
      </div>
      <button
        type="button"
        onClick={() => window.print()}
        className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
      >
        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
        Print / Save PDF
      </button>
    </div>
  );
}
