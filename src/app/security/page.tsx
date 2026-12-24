import Link from "next/link";
import {
  APP_BRAND_NAME,
  PLACEHOLDER_CONTACT_EMAIL,
  REALITY_LAST_REVIEWED,
} from "@/lib/reality/demo-enforcement";

export const dynamic = "force-dynamic";

export default function SecurityDisclosurePage() {
  return (
    <main id="main-content" className="mx-auto max-w-5xl space-y-6 px-4 py-8 text-slate-900">
      <header className="space-y-2 rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wider text-amber-900">
          Security Controls &amp; Responsible Disclosure · Reviewed {REALITY_LAST_REVIEWED}
        </p>
        <h1 className="text-3xl font-bold">{APP_BRAND_NAME} — Security Posture</h1>
        <p className="text-sm text-slate-700">
          Automated tests demonstrate engineering checks, <strong>not</strong> an independent VAPT
          certificate or zero-vulnerability guarantee.
        </p>
        <nav aria-label="Transparency pages" className="flex flex-wrap gap-3 text-xs font-semibold">
          <Link href="/transparency" className="text-teal-800 underline">Reality Ledger</Link>
          <Link href="/known-limitations" className="text-teal-800 underline">Known Limitations</Link>
          <Link href="/legal" className="text-teal-800 underline">Legal Drafts</Link>
        </nav>
      </header>

      <section className="rounded-xl border border-amber-400 bg-amber-50 p-5 text-sm text-amber-950">
        <h2 className="font-bold">Vulnerability Reporting Contact (PLACEHOLDER — LAUNCH BLOCKER RB-05)</h2>
        <p className="mt-1">
          Placeholder address: <code className="font-mono font-bold">{PLACEHOLDER_CONTACT_EMAIL}</code>
        </p>
        <p className="mt-1 text-xs">
          No monitored security inbox or SLA response time is promised yet. Replace this placeholder
          with an actively monitored mailbox before any public launch. Please do not test against real
          patient data or disrupt third-party free-tier hosting.
        </p>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm shadow-sm">
        <h2 className="text-lg font-bold">Automated Tests vs Independent Assurance</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-800">
          <li><strong>Tested in CI:</strong> 190-handler x 8-role RBAC matrix, PostgreSQL 18 ENABLE+FORCE RLS (74 tables), privilege separation (hims_app NOBYPASSRLS), TOTP v2 keyring, concurrency suites, rollback drills, dependency critical gate, strict CSP nonces, shell-only service worker, Docker non-root smoke test.</li>
          <li><strong>NOT completed:</strong> Independent signed VAPT report, 24x7 SOC/incident response, 180-day CERT-In India log storage, KMS/HSM key custody, malware scanning on binary uploads, automated production DR SLA.</li>
          <li><strong>Robots hygiene notice:</strong> <code>/robots.txt</code> disallows indexing, but <strong>noindex is NOT access control</strong>.</li>
        </ul>
      </section>
    </main>
  );
}
