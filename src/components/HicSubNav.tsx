"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const HIC_TABS = [
  { href: "/hic", label: "Foundation & Referrals" },
  { href: "/hic/nutrition", label: "Nutrition & Dietetics" },
  { href: "/hic/wellness", label: "Yoga, Naturopathy & Physio" },
  { href: "/hic/mental-health", label: "Mental Health (Restricted)" },
  { href: "/hic/reviews", label: "Reviews & FHIR R4" },
];

export function HicSubNav() {
  const pathname = usePathname();
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
        <strong>Holistic &amp; Integrative Care (ADR-032) — Engineering Preview:</strong>{" "}
        Clinical hazards CH-08–CH-17 remain UNVALIDATED. Screening bands and rules are
        deterministic aids only — not automated diagnosis or prescribing.
      </div>
      <nav
        aria-label="Holistic Care Modules"
        className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
      >
        {HIC_TABS.map((tab) => {
          const active = pathname === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                active
                  ? "bg-teal-700 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
