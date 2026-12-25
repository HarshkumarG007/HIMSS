import type { Metadata } from "next";
import { SharedRecordRedeemClient } from "@/components/SharedRecordRedeemClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared Record Viewer — HospitalOS DEMO",
  robots: { index: false, follow: false },
};

export default function SharedRecordPage() {
  return (
    <main id="main-content" className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-2xl font-bold text-slate-900">
        Shared Health Record Viewer
      </h1>
      <p className="mt-1 text-sm text-slate-600">
        Read-only, consent-scoped demonstration viewer. No login required; access requires an active, unrevoked, non-expired token.
      </p>
      <div className="mt-6">
        <SharedRecordRedeemClient />
      </div>
    </main>
  );
}
