"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { HicSubNav } from "@/components/HicSubNav";
import { SkeletonTable } from "@/components/LoadingSkeleton";
import { useDashboardUser } from "@/components/DashboardAuthProvider";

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

interface CareConsentSummary {
  id: string;
  patientId: string;
  version: string;
  language: string;
  feePaiseDisclosed: number;
  consentGiven: boolean;
  revokedAt: string | null;
  careService: { code: string; nameEn: string };
}

interface PatientOpt {
  id: string;
  uhid: string;
  fullName: string;
}

interface PractitionerOpt {
  id: string;
  name: string;
  practitionerType: string;
}

const CREDENTIAL_TYPES = [
  "MBBS_MD_SMC",
  "REGISTERED_DIETITIAN_IDA",
  "BNYS_AYUSH",
  "YOGA_THERAPIST_CERT",
  "BPT_MPT_PHYSIO",
  "PSYCHIATRIST_MD",
  "CLINICAL_PSYCHOLOGIST_RCI",
  "COUNSELLOR_UNREGULATED",
  "PREVENTIVE_MEDICINE_MD",
] as const;

export default function HicFoundationPage() {
  const user = useDashboardUser();
  const isAdmin = user.role === "ADMIN";
  const [services, setServices] = useState<CareService[]>([]);
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [consents, setConsents] = useState<CareConsentSummary[]>([]);
  const [patients, setPatients] = useState<PatientOpt[]>([]);
  const [practitioners, setPractitioners] = useState<PractitionerOpt[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Credential form state
  const [credDoctorId, setCredDoctorId] = useState("");
  const [credType, setCredType] = useState<string>("REGISTERED_DIETITIAN_IDA");
  const [credBody, setCredBody] = useState("");
  const [credReg, setCredReg] = useState("");
  const [credJurisdiction, setCredJurisdiction] = useState("IN-DL");
  const [credIssued, setCredIssued] = useState("2025-01-01");
  const [credExpires, setCredExpires] = useState("2028-01-01");

  // Referral form state
  const [refPatientId, setRefPatientId] = useState("");
  const [refServiceId, setRefServiceId] = useState("");
  const [refMode, setRefMode] = useState("AVAILABLE");
  const [refReason, setRefReason] = useState("");
  const [refEmergency, setRefEmergency] = useState(false);

  // Resolve referral state
  const [resolveTargetId, setResolveTargetId] = useState<string | null>(null);
  const [resolveStatus, setResolveStatus] = useState("COMPLETED");
  const [resolveReason, setResolveReason] = useState("");

  // Consent form state
  const [conPatientId, setConPatientId] = useState("");
  const [conServiceId, setConServiceId] = useState("");
  const [conLang, setConLang] = useState<"EN" | "HI">("EN");
  const [conGiven, setConGiven] = useState(true);
  const [conText, setConText] = useState(
    "Patient received service scope, disclosed fee, and voluntary right-to-decline explanation."
  );

  async function refreshAll() {
    setError(null);
    const [sRes, rRes, cRes, conRes] = await Promise.all([
      fetch("/api/hic/services"),
      fetch("/api/hic/referrals"),
      fetch("/api/hic/credentials"),
      fetch("/api/hic/consents"),
    ]);
    const [sJson, rJson, cJson] = await Promise.all([sRes.json(), rRes.json(), cRes.json()]);
    if (!sRes.ok) throw new Error(sJson?.error?.message ?? "Failed to load services");
    if (!rRes.ok) throw new Error(rJson?.error?.message ?? "Failed to load referrals");
    if (!cRes.ok) throw new Error(cJson?.error?.message ?? "Failed to load credentials");
    setServices(sJson.data?.services ?? []);
    setReferrals(rJson.data?.referrals ?? []);
    setCredentials(cJson.data?.credentials ?? []);
    if (conRes.ok) {
      const conJson = await conRes.json();
      setConsents(conJson.data?.consents ?? []);
    }
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [sRes, rRes, cRes, conRes, pRes, prRes] = await Promise.all([
          fetch("/api/hic/services"),
          fetch("/api/hic/referrals"),
          fetch("/api/hic/credentials"),
          fetch("/api/hic/consents"),
          fetch("/api/patients?limit=50"),
          fetch("/api/practitioners"),
        ]);
        const [sJson, rJson, cJson] = await Promise.all([sRes.json(), rRes.json(), cRes.json()]);
        if (!sRes.ok) throw new Error(sJson?.error?.message ?? "Failed to load services");
        if (!rRes.ok) throw new Error(rJson?.error?.message ?? "Failed to load referrals");
        if (!cRes.ok) throw new Error(cJson?.error?.message ?? "Failed to load credentials");
        if (!active) return;
        setServices(sJson.data?.services ?? []);
        setReferrals(rJson.data?.referrals ?? []);
        setCredentials(cJson.data?.credentials ?? []);
        if (conRes.ok) {
          const conJson = await conRes.json();
          setConsents(conJson.data?.consents ?? []);
        }
        if (pRes.ok) {
          const pJson = await pRes.json();
          setPatients(pJson.data?.patients ?? []);
        }
        if (prRes.ok) {
          const prJson = await prRes.json();
          setPractitioners(prJson.data?.practitioners ?? []);
        }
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
    await refreshAll();
  }

  async function handleCreateCredential(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        doctorId: credDoctorId.trim(),
        credentialType: credType,
        issuingBody: credBody.trim(),
        registrationNumber: credReg.trim(),
        jurisdiction: credJurisdiction.trim(),
        issuedAt: new Date(`${credIssued}T00:00:00Z`).toISOString(),
        expiresAt: credExpires ? new Date(`${credExpires}T00:00:00Z`).toISOString() : null,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to record credential");
      return;
    }
    setCredBody("");
    setCredReg("");
    setMessage("Practitioner credential recorded (status: PENDING verification).");
    await refreshAll();
  }

  async function handleCredentialAction(id: string, verificationStatus: "VERIFIED" | "SUSPENDED") {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/hic/credentials/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        verificationStatus,
        statusReason:
          verificationStatus === "VERIFIED"
            ? "Verified against issuing registry evidence"
            : "Suspended pending credential revalidation",
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to update credential status");
      return;
    }
    setMessage(`Credential marked ${verificationStatus}.`);
    await refreshAll();
  }

  async function handleCreateReferral(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/referrals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patientId: refPatientId.trim(),
        careServiceId: refServiceId.trim(),
        mode: refMode,
        requiredReviewKind: refMode === "REQUIRED_REVIEW" ? "REQUIRED_ASSESSMENT" : null,
        clinicalReason: refReason.trim(),
        emergencyOverride: refEmergency,
        initiatedBy: user.role === "DOCTOR" ? "DOCTOR" : "FACILITY_POLICY",
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to create referral");
      return;
    }
    setRefReason("");
    setRefEmergency(false);
    setMessage("Care referral created with fee & policy snapshot.");
    await refreshAll();
  }

  async function handleResolveReferral(e: React.FormEvent) {
    e.preventDefault();
    if (!resolveTargetId) return;
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/hic/referrals/${encodeURIComponent(resolveTargetId)}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: resolveStatus,
        exitReason: resolveReason.trim(),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to resolve referral");
      return;
    }
    setResolveTargetId(null);
    setResolveReason("");
    setMessage(`Referral resolved as ${resolveStatus}.`);
    await refreshAll();
  }

  async function handleRecordConsent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/consents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patientId: conPatientId.trim(),
        careServiceId: conServiceId.trim(),
        language: conLang,
        consentGiven: conGiven,
        consentText: conText.trim(),
        ...(conGiven ? {} : { revokedReason: "Patient declined or withdrew consent" }),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to record consent");
      return;
    }
    setMessage(`CareConsent recorded (${conGiven ? "GRANTED" : "DECLINED/REVOKED"}, ${conLang}).`);
    await refreshAll();
  }

  const persistedServices = services.filter((s) => !s.isTemplateOnly);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          HospitalOS — DEMO · Holistic &amp; Integrative Care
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
          {isAdmin && (
            <button
              type="button"
              onClick={() => void handleInitServices()}
              className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
            >
              Initialize Default 7 Services
            </button>
          )}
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
                <li key={cred.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <p className="font-medium text-slate-900">
                      {cred.doctor.name} · {cred.credentialType}
                    </p>
                    <p className="text-xs text-slate-500">
                      {cred.issuingBody} ({cred.registrationNumber})
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {cred.verificationStatus}
                    </span>
                    {isAdmin && cred.verificationStatus !== "VERIFIED" && (
                      <button
                        type="button"
                        onClick={() => void handleCredentialAction(cred.id, "VERIFIED")}
                        className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                      >
                        Verify
                      </button>
                    )}
                    {isAdmin && cred.verificationStatus === "VERIFIED" && (
                      <button
                        type="button"
                        onClick={() => void handleCredentialAction(cred.id, "SUSPENDED")}
                        className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
                      >
                        Suspend
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {isAdmin && (
            <form onSubmit={(e) => void handleCreateCredential(e)} className="mt-4 space-y-3 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold text-slate-800">Add Practitioner Credential</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="hic-cred-doc" className="block text-xs font-medium text-slate-700">
                    Practitioner
                  </label>
                  <select
                    id="hic-cred-doc"
                    required
                    value={credDoctorId}
                    onChange={(e) => setCredDoctorId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                  >
                    <option value="">Select practitioner…</option>
                    {practitioners.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.practitionerType})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="hic-cred-type" className="block text-xs font-medium text-slate-700">
                    Credential Type
                  </label>
                  <select
                    id="hic-cred-type"
                    value={credType}
                    onChange={(e) => setCredType(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                  >
                    {CREDENTIAL_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="hic-cred-body" className="block text-xs font-medium text-slate-700">
                    Issuing Body
                  </label>
                  <input
                    id="hic-cred-body"
                    required
                    value={credBody}
                    onChange={(e) => setCredBody(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="hic-cred-reg" className="block text-xs font-medium text-slate-700">
                    Registration Number
                  </label>
                  <input
                    id="hic-cred-reg"
                    required
                    minLength={3}
                    value={credReg}
                    onChange={(e) => setCredReg(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="hic-cred-jur" className="block text-xs font-medium text-slate-700">
                    Jurisdiction
                  </label>
                  <input
                    id="hic-cred-jur"
                    required
                    value={credJurisdiction}
                    onChange={(e) => setCredJurisdiction(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="hic-cred-issued" className="block text-xs font-medium text-slate-700">
                      Issued
                    </label>
                    <input
                      id="hic-cred-issued"
                      type="date"
                      required
                      value={credIssued}
                      onChange={(e) => setCredIssued(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="hic-cred-exp" className="block text-xs font-medium text-slate-700">
                      Expires
                    </label>
                    <input
                      id="hic-cred-exp"
                      type="date"
                      value={credExpires}
                      onChange={(e) => setCredExpires(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
                    />
                  </div>
                </div>
              </div>
              <button
                type="submit"
                className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Save Credential
              </button>
            </form>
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
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">
                      {ref.patient.uhid} — {ref.careService.nameEn}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                        {ref.status}
                      </span>
                      {ref.status === "OPEN" && (
                        <button
                          type="button"
                          onClick={() => setResolveTargetId(ref.id)}
                          className="rounded border border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Resolve
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">
                    {ref.mode} · ₹{(ref.feePaiseSnapshot / 100).toFixed(2)} · {ref.clinicalReason}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {resolveTargetId && (
            <form onSubmit={(e) => void handleResolveReferral(e)} className="mt-3 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
              <p className="text-xs font-semibold text-amber-950">Resolve Referral {resolveTargetId}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label htmlFor="hic-res-status" className="block text-xs font-medium text-slate-700">
                    Resolution Status
                  </label>
                  <select
                    id="hic-res-status"
                    value={resolveStatus}
                    onChange={(e) => setResolveStatus(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                  >
                    <option value="COMPLETED">COMPLETED</option>
                    <option value="DECLINED">DECLINED</option>
                    <option value="EXEMPTED">EXEMPTED</option>
                    <option value="SERVICE_UNAVAILABLE">SERVICE_UNAVAILABLE</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="hic-res-reason" className="block text-xs font-medium text-slate-700">
                    Audited Exit Reason
                  </label>
                  <input
                    id="hic-res-reason"
                    required
                    minLength={5}
                    value={resolveReason}
                    onChange={(e) => setResolveReason(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="rounded bg-amber-800 px-3 py-1 text-xs font-semibold text-white">
                  Confirm Resolution
                </button>
                <button
                  type="button"
                  onClick={() => setResolveTargetId(null)}
                  className="rounded border border-slate-300 bg-white px-3 py-1 text-xs text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <form onSubmit={(e) => void handleCreateReferral(e)} className="mt-4 space-y-3 border-t border-slate-200 pt-4">
            <h3 className="text-sm font-semibold text-slate-800">Create Care Referral</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="hic-ref-pat" className="block text-xs font-medium text-slate-700">
                  Patient
                </label>
                <select
                  id="hic-ref-pat"
                  required
                  value={refPatientId}
                  onChange={(e) => setRefPatientId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                >
                  <option value="">Select patient…</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.uhid} · {p.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="hic-ref-svc" className="block text-xs font-medium text-slate-700">
                  Care Service
                </label>
                <select
                  id="hic-ref-svc"
                  required
                  value={refServiceId}
                  onChange={(e) => setRefServiceId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                >
                  <option value="">Select service…</option>
                  {persistedServices.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.nameEn}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="hic-ref-mode" className="block text-xs font-medium text-slate-700">
                  Mode
                </label>
                <select
                  id="hic-ref-mode"
                  value={refMode}
                  onChange={(e) => setRefMode(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                >
                  <option value="AVAILABLE">AVAILABLE</option>
                  <option value="RECOMMENDED">RECOMMENDED</option>
                  <option value="REQUIRED_REVIEW">REQUIRED_REVIEW</option>
                </select>
              </div>
              <div>
                <label htmlFor="hic-ref-reason" className="block text-xs font-medium text-slate-700">
                  Clinical Reason
                </label>
                <input
                  id="hic-ref-reason"
                  required
                  minLength={5}
                  value={refReason}
                  onChange={(e) => setRefReason(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>
            </div>
            <label htmlFor="hic-ref-emg" className="inline-flex items-center gap-2 text-xs text-slate-700">
              <input
                id="hic-ref-emg"
                type="checkbox"
                checked={refEmergency}
                onChange={(e) => setRefEmergency(e.target.checked)}
              />
              Emergency override (audited — never blocks urgent care)
            </label>
            <div>
              <button
                type="submit"
                disabled={persistedServices.length === 0}
                className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Create Referral
              </button>
            </div>
          </form>
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Record Separate Care Consent (EN / HI)</h2>
        <form onSubmit={(e) => void handleRecordConsent(e)} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="hic-con-pat" className="block text-xs font-medium text-slate-700">
              Patient
            </label>
            <select
              id="hic-con-pat"
              required
              value={conPatientId}
              onChange={(e) => setConPatientId(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
            >
              <option value="">Select patient…</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.uhid} · {p.fullName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="hic-con-svc" className="block text-xs font-medium text-slate-700">
              Care Service
            </label>
            <select
              id="hic-con-svc"
              required
              value={conServiceId}
              onChange={(e) => setConServiceId(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
            >
              <option value="">Select service…</option>
              {persistedServices.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · ₹{(s.feePaise / 100).toFixed(0)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="hic-con-lang" className="block text-xs font-medium text-slate-700">
              Language
            </label>
            <select
              id="hic-con-lang"
              value={conLang}
              onChange={(e) => setConLang(e.target.value as "EN" | "HI")}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
            >
              <option value="EN">English (EN)</option>
              <option value="HI">Hindi (HI)</option>
            </select>
          </div>
          <div className="flex items-end pb-1">
            <label htmlFor="hic-con-given" className="inline-flex items-center gap-2 text-xs text-slate-700">
              <input
                id="hic-con-given"
                type="checkbox"
                checked={conGiven}
                onChange={(e) => setConGiven(e.target.checked)}
              />
              Consent granted (uncheck to revoke/decline)
            </label>
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <label htmlFor="hic-con-text" className="block text-xs font-medium text-slate-700">
              Disclosed Consent Text (SHA-256 hashed on server)
            </label>
            <textarea
              id="hic-con-text"
              rows={2}
              required
              minLength={20}
              value={conText}
              onChange={(e) => setConText(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <button
              type="submit"
              disabled={persistedServices.length === 0}
              className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              Record Consent
            </button>
          </div>
        </form>
        {consents.length > 0 && (
          <div className="mt-4 overflow-x-auto border-t border-slate-200 pt-3">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 uppercase text-slate-500">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Service</th>
                  <th scope="col" className="px-3 py-2 font-medium">Version / Lang</th>
                  <th scope="col" className="px-3 py-2 font-medium">Fee Disclosed</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="px-3 py-2 font-medium">Print</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {consents.map((con) => (
                  <tr key={con.id}>
                    <td className="px-3 py-2 font-medium text-slate-900">
                      {con.careService.code} · {con.careService.nameEn}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-700">
                      {con.version} / {con.language}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-700">
                      ₹{(con.feePaiseDisclosed / 100).toFixed(2)}
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-800">
                      {con.revokedAt ? "REVOKED" : con.consentGiven ? "GRANTED" : "DECLINED"}
                    </td>
                    <td className="px-3 py-2">
                      <Link
                        href={`/print/consents/${con.id}`}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Print Consent
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
