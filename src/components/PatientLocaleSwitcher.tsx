"use client";

import { Languages } from "lucide-react";
import {
  PATIENT_LOCALE_OPTIONS,
  type PatientLocale,
} from "@/lib/i18n/patient-access";

export function PatientLocaleSwitcher({
  locale,
  onChange,
  variant = "light",
  compact = false,
}: {
  locale: PatientLocale;
  onChange: (next: PatientLocale) => void;
  variant?: "light" | "dark";
  compact?: boolean;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label="Language selector"
    >
      <Languages
        className={`h-4 w-4 shrink-0 ${
          variant === "dark" ? "text-slate-400" : "text-slate-500"
        }`}
        aria-hidden="true"
      />
      {PATIENT_LOCALE_OPTIONS.map((opt) => {
        const active = locale === opt.code;
        const cls =
          variant === "dark"
            ? active
              ? "bg-teal-500 text-slate-950"
              : "bg-slate-800 text-slate-200 hover:bg-slate-700"
            : active
              ? "bg-teal-800 text-white"
              : "bg-slate-200 text-slate-800 hover:bg-slate-300";
        return (
          <button
            key={opt.code}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.code)}
            className={`min-h-[32px] rounded-md ${
              compact ? "px-2 py-1 text-xs" : "px-2.5 py-1.5 text-xs"
            } font-bold transition-colors ${cls}`}
          >
            {compact ? opt.shortLabel : opt.label}
          </button>
        );
      })}
    </div>
  );
}
