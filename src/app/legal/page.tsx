import Link from "next/link";
import {
  APP_BRAND_NAME,
  NON_AFFILIATION_NOTICE,
  PLACEHOLDER_CONTACT_EMAIL,
  REALITY_LAST_REVIEWED,
} from "@/lib/reality/demo-enforcement";
import { LEGAL_FRAMEWORK_REGISTER } from "@/lib/reality/registry";

export const dynamic = "force-dynamic";

export default function LegalDraftsPage() {
  return (
    <main id="main-content" className="mx-auto max-w-6xl space-y-6 px-4 py-8 text-slate-900">
      <header className="space-y-2 rounded-2xl border border-red-300 bg-red-50 p-6 text-red-950 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wider">
          UNREVIEWED LEGAL DRAFTS — REQUIRES QUALIFIED INDIAN LEGAL COUNSEL · {REALITY_LAST_REVIEWED}
        </p>
        <h1 className="text-3xl font-bold">{APP_BRAND_NAME} — Legal &amp; Regulatory Register</h1>
        <p className="text-sm">
          This page summarizes applicable legal frameworks for engineering awareness only. It is{" "}
          <strong>not legal advice</strong> and does not eliminate statutory, tort, consumer, or
          regulatory duties for creators or operators.
        </p>
        <p className="text-xs font-semibold">{NON_AFFILIATION_NOTICE}</p>
        <p className="text-xs">
          Grievance / Legal contact placeholder:{" "}
          <code className="font-mono font-bold">{PLACEHOLDER_CONTACT_EMAIL}</code> (must be replaced
          prior to public launch — Release Blocker RB-05).
        </p>
        <nav aria-label="Transparency pages" className="flex flex-wrap gap-3 pt-1 text-xs font-semibold">
          <Link href="/transparency" className="underline">Reality Ledger</Link>
          <Link href="/known-limitations" className="underline">Known Limitations</Link>
          <Link href="/security" className="underline">Security &amp; Disclosure</Link>
        </nav>
      </header>

      <div className="space-y-4">
        {LEGAL_FRAMEWORK_REGISTER.map((item) => (
          <article key={item.id} className="rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold">{item.name}</h2>
              <span className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-950">
                {item.reviewStatus}
              </span>
            </div>
            <dl className="mt-2 grid gap-2 sm:grid-cols-2">
              <div><dt className="font-bold">Jurisdiction</dt><dd>{item.jurisdiction}</dd></div>
              <div><dt className="font-bold">Source check</dt><dd>{item.sourceVerification}</dd></div>
              <div><dt className="font-bold">Why it may apply</dt><dd>{item.applicability}</dd></div>
              <div><dt className="font-bold">Key provisions</dt><dd>{item.provisions}</dd></div>
              <div><dt className="font-bold">Current status</dt><dd>{item.currentStatus}</dd></div>
              <div><dt className="font-bold">Evidence</dt><dd>{item.evidence.join("; ")}</dd></div>
              <div className="sm:col-span-2">
                <dt className="font-bold">Open questions for counsel</dt>
                <dd>
                  <ul className="list-disc pl-5">
                    {item.openQuestions.map((q) => <li key={q}>{q}</li>)}
                  </ul>
                </dd>
              </div>
            </dl>
          </article>
        ))}
      </div>

      <footer className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700">
        Repository license: MIT License (Copyright © 2026 Harsh Kumar Gupta). The MIT license governs
        software licensing only and does <strong>not</strong> replace privacy notices, commercial
        contracts, DPA/MSA terms, regulatory approvals, or statutory duties.
      </footer>
    </main>
  );
}
