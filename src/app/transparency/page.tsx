import Link from "next/link";
import {
  CAPABILITY_STATUS_LABELS,
  type CapabilityStatus,
} from "@/lib/reality/capability-status";
import {
  APP_BRAND_NAME,
  NON_AFFILIATION_NOTICE,
  REALITY_FRAMEWORK_NAME,
  REALITY_LAST_REVIEWED,
  REALITY_REGISTRY_VERSION,
} from "@/lib/reality/demo-enforcement";
import {
  CAPABILITY_DISCLOSURES,
  DISCLOSURE_CHANGELOG,
  LEGAL_FRAMEWORK_REGISTER,
  RELEASE_BLOCKERS,
} from "@/lib/reality/registry";

export const dynamic = "force-dynamic";

function groupByPrimary(statuses: CapabilityStatus[]) {
  return CAPABILITY_DISCLOSURES.filter((c) => statuses.includes(c.status));
}

export default function TransparencyPage() {
  const implemented = groupByPrimary(["implemented"]);
  const partial = groupByPrimary(["partially_implemented"]);
  const simulatedOrStubbed = groupByPrimary(["simulated", "stubbed"]);

  return (
    <main id="main-content" className="mx-auto max-w-6xl space-y-8 px-4 py-8 text-slate-900">
      <header className="space-y-3 rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wider text-red-800">
          {REALITY_FRAMEWORK_NAME} · Reality Ledger v{REALITY_REGISTRY_VERSION} · Reviewed {REALITY_LAST_REVIEWED}
        </p>
        <h1 className="text-3xl font-bold">{APP_BRAND_NAME} — Live Reality Ledger</h1>
        <p className="max-w-3xl text-sm text-slate-700">
          &ldquo;We would rather disclose a limitation than create a false expectation.&rdquo; Every
          capability below separates implementation, automated tests, independent verification, and
          production approval. Automated CI passing never implies clinical safety or legal approval.
        </p>
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <strong>Non-Affiliation:</strong> {NON_AFFILIATION_NOTICE}{" "}
          <strong>Disclaimer:</strong> No disclosure, watermark, or MIT license clause guarantees zero
          legal liability. Indian healthcare, privacy, and medical-device counsel must review before
          any real-world deployment.
        </p>
        <nav aria-label="Transparency pages" className="flex flex-wrap gap-3 text-xs font-semibold">
          <Link href="/known-limitations" className="text-teal-800 underline">Known Limitations</Link>
          <Link href="/security" className="text-teal-800 underline">Security &amp; Disclosure</Link>
          <Link href="/legal" className="text-teal-800 underline">Legal &amp; Regulatory Drafts</Link>
          <Link href="/login" className="text-slate-700 underline">Back to Login</Link>
        </nav>
      </header>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">A. Implemented Capabilities (Engineering Evidence Only — Production NOT Approved)</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {implemented.map((cap) => (
            <article key={cap.id} className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold">{cap.name}</h3>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-800">
                  {CAPABILITY_STATUS_LABELS[cap.status]} · {cap.independentValidation ? "Independently Validated" : "Not Independently Validated"}
                </span>
              </div>
              <p className="mt-1.5 text-slate-700">{cap.actualBehavior}</p>
              <p className="mt-2"><strong>Evidence:</strong> {cap.evidence.join("; ")}</p>
              <p className="mt-1"><strong>Known limitations:</strong> {cap.limitations.join(" ")}</p>
              <p className="mt-1 text-red-900"><strong>Consequences if misused:</strong> {cap.potentialConsequences.join(" ")}</p>
              <p className="mt-1"><strong>Explicitly NOT claimed:</strong> {cap.explicitlyNotClaimed.join(", ")}</p>
              <p className="mt-1 text-slate-600">
                External dependencies: {cap.externalDependencies.join(", ")} · Last verified: {cap.lastVerified} · Production approval: <strong className="uppercase text-red-800">{cap.productionApproval}</strong>
              </p>
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">B. Partially Implemented &amp; C. Simulated / Stubbed</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {[...partial, ...simulatedOrStubbed].map((cap) => (
            <article key={cap.id} className="rounded-xl border border-amber-300 bg-amber-50/40 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold">{cap.name}</h3>
                <span className="rounded bg-amber-200 px-2 py-0.5 font-semibold text-amber-950">
                  {CAPABILITY_STATUS_LABELS[cap.status]}
                </span>
              </div>
              <p className="mt-1.5 text-slate-800">{cap.actualBehavior}</p>
              <p className="mt-1"><strong>Missing / Limitations:</strong> {cap.limitations.join(" ")}</p>
              <p className="mt-1 text-red-900"><strong>Explicitly NOT claimed:</strong> {cap.explicitlyNotClaimed.join(", ")}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-xl font-bold">D. Explicitly NOT Implemented &amp; E. NOT Independently Verified</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-800">
          <li>No real emergency ambulance dispatch, hospital booking, or SMS/WhatsApp/email delivery on the ₹0 prototype.</li>
          <li>No live payment gateway (UPI/card), statutory GST e-invoicing, or PM-JAY/TPA clearinghouse APIs.</li>
          <li>No built-in encrypted video/TURN server, call recording, e-sign, or live RMP/NMC verification.</li>
          <li>No live NHA ABDM HIP/HIU exchange or NABL/HL7/ASTM lab analyzer integrations.</li>
          <li>No encrypted offline PHI storage/sync; no Windows Authenticode or Apple notarization.</li>
          <li><strong>Not independently verified:</strong> No signed VAPT report, no practicing-clinician validation for CH-01–CH-17, no independent DPDP/MHCA/CDSCO legal audit, no India ap-south-1 DR exercise, no 180-day CERT-In SIEM.</li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">F. Certifications &amp; Regulatory Position (All Unreviewed Drafts)</h2>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-700">
              <tr><th className="px-4 py-2.5">Framework / Standard</th><th className="px-4 py-2.5">Current Honest Status</th><th className="px-4 py-2.5">Review</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {LEGAL_FRAMEWORK_REGISTER.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2.5 font-semibold">{l.name}</td>
                  <td className="px-4 py-2.5">{l.currentStatus}</td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-amber-900">{l.reviewStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">G. Production Release Blockers</h2>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-700">
              <tr><th className="px-4 py-2">ID</th><th className="px-4 py-2">Category</th><th className="px-4 py-2">Requirement</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Owner</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {RELEASE_BLOCKERS.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-2 font-mono">{b.id}</td>
                  <td className="px-4 py-2 font-semibold">{b.category}</td>
                  <td className="px-4 py-2">{b.requirement}</td>
                  <td className="px-4 py-2 font-bold text-red-800">{b.status}</td>
                  <td className="px-4 py-2">{b.owner}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
        <h2 className="text-xl font-bold">H. Disclosure Changelog</h2>
        {DISCLOSURE_CHANGELOG.map((entry) => (
          <p key={entry.version}>
            <strong>v{entry.version} ({entry.date})</strong> [{entry.ref}]: {entry.summary}
          </p>
        ))}
      </section>
    </main>
  );
}
