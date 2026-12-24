"use client";

import { useEffect, useState } from "react";
import { HicSubNav } from "@/components/HicSubNav";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface CareService {
  id: string;
  code: string;
  nameEn: string;
  nameHi: string;
  category: string;
  defaultMode: string;
  feePaise: number;
  requiresPhysicianReview: boolean;
  isTemplateOnly?: boolean;
}

interface Referral {
  id: string;
  status: string;
  mode: string;
  initiatedBy: string;
  feePaiseSnapshot: number;
  clinicalReason: string;
  exitReason: string | null;
  patient: { uhid: string; fullName: string };
  careService: { code: string; nameEn: string };
}

interface Credential {
  id: string;
  credentialType: string;
  issuingBody: string;
  registrationNumber: string;
  verificationStatus: string;
  expiresAt: string | null;
  doctor: { name: string; practitionerType: string; legacyGrandfathered: boolean };
}

export default function HicFoundationPage() {
  const [services, setServices] = useState<CareService[]>([]);
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [sRes, rRes, cRes] = await Promise.all([
        fetch("/api/hic/services"),
        fetch("/api/hic/referrals"),
        fetch("/api/hic/credentials"),
      ]);
      const [sJson, rJson, cJson] = await Promise.all([sRes.json(), rRes.json(), cRes.json()]);
      if (!sRes.ok) throw new Error(sJson?.error?.message ?? "Failed to load services");
      if (!rRes.ok) throw new Error(rJson?.error?.message ?? "Failed to load referrals");
      if (!cRes.ok) throw new Error(cJson?.error?.message ?? "Failed to load credentials");
      setServices(sJson.data?.services ?? []);
      setReferrals(rJson.data?.referrals ?? []);
      setCredentials(cJson.data?.credentials ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load Holistic Care data");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [sRes, rRes, cRes] = await Promise.all([
          fetch("/api/hic/services"),
          fetch("/api/hic/referrals"),
          fetch("/api/hic/credentials"),
        ]);
        const [sJson, rJson, cJson] = await Promise.all([sRes.json(), rRes.json(), cRes.json()]);
        if (!sRes.ok) throw new Error(sJson?.error?.message ?? "Failed to load services");
        if (!rRes.ok) throw new Error(rJson?.error?.message ?? "Failed to load referrals");
        if (!cRes.ok) throw new Error(cJson?.error?.message ?? "Failed to load credentials");
        if (!active) return;
        setServices(sJson.data?.services ?? []);
        setReferrals(rJson.data?.referrals ?? []);
        setCredentials(cJson.data?.credentials ?? []);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Failed to load Holistic Care data");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleInitServices() {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initializeDefaults: true }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Unable to initialize default services");
      return;
    }
    setMessage("Initialized 7 default Holistic & Integrative Care services for this facility.");
    await loadAll();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          HIMSS Holistic &amp; Integrative Care
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          One patient, one health record, multiple credentialed professionals. Separate
          consents, auditable referrals, and explicit capability-based access.
        </p>
      </div>

      <HicSubNav />

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {message && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          {message}
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            Seven-Service Catalogue ({services.length})
          </h2>
          <button
            type="button"
            onClick={() => void handleInitServices()}
            className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
          >
            Initialize Default 7 Services
          </button>
        </div>
        {loading ? (
          <div className="mt-4">
            <SkeletonTable rows={4} label="Loading services..." />
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th scope="col" className="px-3 py-2">Code</th>
                  <th scope="col" className="px-3 py-2">Service (EN / HI)</th>
                  <th scope="col" className="px-3 py-2">Default Mode</th>
                  <th scope="col" className="px-3 py-2">Fee</th>
                  <th scope="col" className="px-3 py-2">MD Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {services.map((svc) => (
                  <tr key={svc.id}>
                    <td className="px-3 py-2 font-mono text-xs text-slate-700">{svc.code}</td>
                    <td className="px-3 py-2">
                      <p className="font-medium text-slate-900">{svc.nameEn}</p>
                      <p className="text-xs text-slate-500">{svc.nameHi}</p>
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-700">{svc.defaultMode}</td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-800">
                      ₹{(svc.feePaise / 100).toFixed(2)}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-700">
                      {svc.requiresPhysicianReview ? "Required" : "Optional"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Practitioner Credentials ({credentials.length})
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Verified, unexpired credentials unlock allied &amp; mental-health capabilities.
          </p>
          {credentials.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No credentials recorded yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {credentials.map((cred) => (
                <li key={cred.id} className="flex items-center justify-between gap-2 py-2.5">
                  <div>
                    <p className="font-medium text-slate-900">
                      {cred.doctor.name} · {cred.credentialType}
                    </p>
                    <p className="text-xs text-slate-500">
                      {cred.issuingBody} ({cred.registrationNumber})
                    </p>
                  </div>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                    {cred.verificationStatus}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Active &amp; Recent Referrals ({referrals.length})
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Required reviews never coerce treatment. Declined/exempted exits are audited.
          </p>
          {referrals.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No referrals recorded yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {referrals.map((ref) => (
                <li key={ref.id} className="py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">
                      {ref.patient.uhid} — {ref.careService.nameEn}
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {ref.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {ref.mode} · ₹{(ref.feePaiseSnapshot / 100).toFixed(2)} · {ref.clinicalReason}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
