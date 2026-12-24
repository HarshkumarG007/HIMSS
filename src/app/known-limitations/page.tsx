import Link from "next/link";
import { APP_BRAND_NAME, REALITY_LAST_REVIEWED } from "@/lib/reality/demo-enforcement";
import { KNOWN_LIMITATIONS } from "@/lib/reality/registry";

export const dynamic = "force-dynamic";

export default function KnownLimitationsPage() {
  return (
    <main id="main-content" className="mx-auto max-w-6xl space-y-6 px-4 py-8 text-slate-900">
      <header className="space-y-2 rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wider text-red-800">
          Public Known-Limitations Register · Reviewed {REALITY_LAST_REVIEWED}
        </p>
        <h1 className="text-3xl font-bold">{APP_BRAND_NAME} — Known Limitations &amp; Open Risks</h1>
        <p className="text-sm text-slate-700">
          Unresolved clinical, security, legal, infrastructure, and operational limitations are
          published here openly. Never assume a polished UI means an issue is resolved.
        </p>
        <nav aria-label="Transparency pages" className="flex flex-wrap gap-3 text-xs font-semibold">
          <Link href="/transparency" className="text-teal-800 underline">Reality Ledger</Link>
          <Link href="/security" className="text-teal-800 underline">Security &amp; Disclosure</Link>
          <Link href="/legal" className="text-teal-800 underline">Legal Drafts</Link>
        </nav>
      </header>

      <div className="space-y-3">
        {KNOWN_LIMITATIONS.map((lim) => (
          <article key={lim.id} className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold">
                <span className="mr-2 font-mono text-slate-600">{lim.id}</span>
                {lim.title}
              </h2>
              <span className="rounded bg-red-100 px-2 py-0.5 font-bold text-red-900">
                {lim.severity} · {lim.status}
              </span>
            </div>
            <p className="mt-1.5 text-slate-800">{lim.description}</p>
            <p className="mt-1 text-red-900"><strong>Consequence:</strong> {lim.consequence}</p>
            <p className="mt-1"><strong>Current mitigation:</strong> {lim.mitigation}</p>
            <p className="mt-1 text-slate-600">
              Affected modules: {lim.modules.join(", ")} · Last reviewed: {lim.lastReviewed}
            </p>
          </article>
        ))}
      </div>
    </main>
  );
}
