"use client";

import { useEffect, useState } from "react";
import { HicSubNav } from "@/components/HicSubNav";
import { useDashboardUser } from "@/components/DashboardAuthProvider";

interface WellnessAssessment {
  id: string;
  instrumentCode: string;
  instrumentVersion: string;
  totalScore: number;
  screeningBand: string;
  disclaimer: string;
  patient: { uhid: string; fullName: string };
}

interface MentalHealthNoteSummary {
  id: string;
  patientId: string;
  contentSha256: string;
  crisisFlag: boolean;
  escalationOutcome: string | null;
  createdAt: string;
}

interface AccessGrant {
  id: string;
  patientId: string;
  granteeUserId: string;
  expiresAt: string;
  revokedAt: string | null;
  patient: { uhid: string; fullName: string };
  grantee: { name: string };
}

interface PatientOpt {
  id: string;
  uhid: string;
  fullName: string;
}

export default function HicMentalHealthPage() {
  const user = useDashboardUser();
  const isDoctor = user.role === "DOCTOR";
  const canManageGrants = user.role === "ADMIN" || user.role === "DOCTOR";

  const [assessments, setAssessments] = useState<WellnessAssessment[]>([]);
  const [notes, setNotes] = useState<MentalHealthNoteSummary[]>([]);
  const [grants, setGrants] = useState<AccessGrant[]>([]);
  const [patients, setPatients] = useState<PatientOpt[]>([]);
  const [noteAccessDenied, setNoteAccessDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Note form (DOCTOR only)
  const [nPatientId, setNPatientId] = useState("");
  const [nBody, setNBody] = useState("");
  const [nCrisis, setNCrisis] = useState(false);
  const [nEscOutcome, setNEscOutcome] = useState("");
  const [nEscUserId, setNEscUserId] = useState("");

  // Screening form (DOCTOR only)
  const [wPatientId, setWPatientId] = useState("");
  const [wCode, setWCode] = useState("WELLNESS_SCREEN");
  const [wVer, setWVer] = useState("v1");
  const [wLang, setWLang] = useState<"EN" | "HI">("EN");
  const [wScore, setWScore] = useState(0);
  const [wBand, setWBand] = useState("MINIMAL");

  // Break-glass grant form (ADMIN / DOCTOR — self-grant strictly forbidden server & DB)
  const [gPatientId, setGPatientId] = useState("");
  const [gGranteeUserId, setGGranteeUserId] = useState("");
  const [gJustification, setGJustification] = useState("");
  const [gHours, setGHours] = useState(24);

  async function refreshAll() {
    const [aRes, nRes, gRes] = await Promise.all([
      fetch("/api/hic/mental-health/assessments"),
      fetch("/api/hic/mental-health/notes"),
      canManageGrants ? fetch("/api/hic/mental-health/grants") : Promise.resolve(null),
    ]);
    if (aRes.ok) setAssessments((await aRes.json()).data?.assessments ?? []);
    if (nRes.status === 403) {
      setNoteAccessDenied(true);
    } else if (nRes.ok) {
      setNoteAccessDenied(false);
      setNotes((await nRes.json()).data?.notes ?? []);
    }
    if (gRes && gRes.ok) setGrants((await gRes.json()).data?.grants ?? []);
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [aRes, nRes, gRes, pRes] = await Promise.all([
          fetch("/api/hic/mental-health/assessments"),
          fetch("/api/hic/mental-health/notes"),
          canManageGrants ? fetch("/api/hic/mental-health/grants") : Promise.resolve(null),
          fetch("/api/patients?limit=50"),
        ]);
        if (!active) return;
        if (aRes.ok) setAssessments((await aRes.json()).data?.assessments ?? []);
        if (nRes.status === 403) {
          setNoteAccessDenied(true);
        } else if (nRes.ok) {
          setNotes((await nRes.json()).data?.notes ?? []);
        }
        if (gRes && gRes.ok) setGrants((await gRes.json()).data?.grants ?? []);
        if (pRes.ok) setPatients((await pRes.json()).data?.patients ?? []);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Failed to load mental health module");
      }
    })();
    return () => {
      active = false;
    };
  }, [canManageGrants]);

  async function handleCreateNote(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/mental-health/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patientId: nPatientId,
        noteBody: nBody.trim(),
        crisisFlag: nCrisis,
        ...(nCrisis
          ? {
              escalationOutcome: nEscOutcome.trim(),
              escalatedToUserId: nEscUserId.trim(),
            }
          : {}),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to save mental health note");
      return;
    }
    setNBody("");
    setNCrisis(false);
    setNEscOutcome("");
    setNEscUserId("");
    setMessage("Confidential note saved (audit log holds ID + SHA-256 hash only).");
    await refreshAll();
  }

  async function handleCreateAssessment(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/mental-health/assessments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patientId: wPatientId,
        instrumentCode: wCode.trim().toUpperCase(),
        instrumentVersion: wVer.trim(),
        language: wLang,
        totalScore: Number(wScore),
        screeningBand: wBand,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to record wellness screening");
      return;
    }
    setWScore(0);
    setMessage("Wellness screening band recorded (non-diagnostic; zero copyrighted text stored).");
    await refreshAll();
  }

  async function handleCreateGrant(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/mental-health/grants", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patientId: gPatientId,
        granteeUserId: gGranteeUserId.trim(),
        justification: gJustification.trim(),
        durationHours: Number(gHours),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to create break-glass grant");
      return;
    }
    setGGranteeUserId("");
    setGJustification("");
    setMessage("Time-bounded break-glass access grant created and audited.");
    await refreshAll();
  }

  async function handleRevokeGrant(grantId: string) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/mental-health/grants", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grantId }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to revoke grant");
      return;
    }
    setMessage("Break-glass access grant revoked immediately.");
    await refreshAll();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Confidential Mental Health &amp; Emotional Wellness
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Protected by restrictive PostgreSQL RLS: only the assigned treating practitioner or
          holders of an active, unexpired break-glass grant can read note bodies. No standing
          administrator SELECT access exists.
        </p>
      </div>
      <HicSubNav />

      <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4 text-xs text-indigo-950">
        <strong>Privacy &amp; Copyright Safeguard (CH-16, CH-17):</strong> Audit logs store
        note IDs and SHA-256 content hashes only (zero note text). Screening instruments store
        code, version, total score, and band only — zero copyrighted PHQ-9/GAD-7 item wording.
        Screening band, not diagnosis.
      </div>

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

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Confidential Clinical Notes ({notes.length})
          </h2>
          {noteAccessDenied ? (
            <p className="mt-3 rounded-md bg-slate-50 p-3 text-sm text-slate-700">
              Access restricted (403). Your role does not hold standing read access to
              confidential mental health note bodies.
            </p>
          ) : notes.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">
              No confidential notes visible under your active treating/grant context.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {notes.map((n) => (
                <li key={n.id} className="py-2.5">
                  <p className="font-mono text-xs text-slate-700">
                    ID {n.id} · SHA-256 {n.contentSha256.slice(0, 12)}…
                  </p>
                  <p className="text-xs text-slate-500">
                    {n.crisisFlag ? `Crisis escalated: ${n.escalationOutcome}` : "Routine note"}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {isDoctor && (
            <form onSubmit={(e) => void handleCreateNote(e)} className="mt-4 space-y-3 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold text-slate-800">Author Confidential Note</h3>
              <div>
                <label htmlFor="mh-note-pat" className="block text-xs font-medium text-slate-700">Patient</label>
                <select id="mh-note-pat" required value={nPatientId} onChange={(e) => setNPatientId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                  <option value="">Select patient…</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>{p.uhid} · {p.fullName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="mh-note-body" className="block text-xs font-medium text-slate-700">Note Body (never written to AuditLog)</label>
                <textarea id="mh-note-body" rows={3} required minLength={5} value={nBody} onChange={(e) => setNBody(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <label htmlFor="mh-note-crisis" className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input id="mh-note-crisis" type="checkbox" checked={nCrisis} onChange={(e) => setNCrisis(e.target.checked)} />
                Crisis flag (requires independent active clinician escalation)
              </label>
              {nCrisis && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label htmlFor="mh-esc-usr" className="block text-xs font-medium text-slate-700">Escalated To (User ID)</label>
                    <input id="mh-esc-usr" required value={nEscUserId} onChange={(e) => setNEscUserId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="mh-esc-out" className="block text-xs font-medium text-slate-700">Escalation Outcome</label>
                    <input id="mh-esc-out" required minLength={5} value={nEscOutcome} onChange={(e) => setNEscOutcome(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
                  </div>
                </div>
              )}
              <div>
                <button type="submit" className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
                  Save Confidential Note
                </button>
              </div>
            </form>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Wellness Screening Bands ({assessments.length})
          </h2>
          {assessments.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No screening scores recorded yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {assessments.map((a) => (
                <li key={a.id} className="py-2.5">
                  <p className="font-medium text-slate-900">
                    {a.patient.uhid} — {a.instrumentCode} v{a.instrumentVersion}: {a.totalScore} (
                    {a.screeningBand})
                  </p>
                  <p className="text-xs text-slate-500">{a.disclaimer}</p>
                </li>
              ))}
            </ul>
          )}

          {isDoctor && (
            <form onSubmit={(e) => void handleCreateAssessment(e)} className="mt-4 space-y-3 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold text-slate-800">Record Screening Score</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mh-wa-pat" className="block text-xs font-medium text-slate-700">Patient</label>
                  <select id="mh-wa-pat" required value={wPatientId} onChange={(e) => setWPatientId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                    <option value="">Select patient…</option>
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>{p.uhid} · {p.fullName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="mh-wa-code" className="block text-xs font-medium text-slate-700">Instrument Code</label>
                  <input id="mh-wa-code" required value={wCode} onChange={(e) => setWCode(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs" />
                </div>
                <div>
                  <label htmlFor="mh-wa-ver" className="block text-xs font-medium text-slate-700">Version</label>
                  <input id="mh-wa-ver" required value={wVer} onChange={(e) => setWVer(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
                </div>
                <div>
                  <label htmlFor="mh-wa-lang" className="block text-xs font-medium text-slate-700">Language</label>
                  <select id="mh-wa-lang" value={wLang} onChange={(e) => setWLang(e.target.value as "EN" | "HI")} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                    <option value="EN">EN</option>
                    <option value="HI">HI</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="mh-wa-score" className="block text-xs font-medium text-slate-700">Total Score</label>
                  <input id="mh-wa-score" type="number" min={0} max={200} value={wScore} onChange={(e) => setWScore(Number(e.target.value))} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
                </div>
                <div>
                  <label htmlFor="mh-wa-band" className="block text-xs font-medium text-slate-700">Screening Band</label>
                  <select id="mh-wa-band" value={wBand} onChange={(e) => setWBand(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                    <option value="MINIMAL">MINIMAL</option>
                    <option value="MILD">MILD</option>
                    <option value="MODERATE">MODERATE</option>
                    <option value="MODERATELY_SEVERE">MODERATELY_SEVERE</option>
                    <option value="SEVERE">SEVERE</option>
                  </select>
                </div>
              </div>
              <button type="submit" className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
                Save Screening Band
              </button>
            </form>
          )}
        </section>
      </div>

      {canManageGrants && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Break-Glass Access Grants ({grants.length})
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Time-bounded (1–72h) cross-cover access to another clinician&apos;s notes. Self-granting is blocked at app + database CHECK/RLS layers.
          </p>
          {grants.length > 0 && (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {grants.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <p className="font-medium text-slate-900">
                      {g.patient.uhid} → {g.grantee.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      Expires {new Date(g.expiresAt).toLocaleString()} {g.revokedAt ? "· REVOKED" : "· ACTIVE"}
                    </p>
                  </div>
                  {!g.revokedAt && (
                    <button
                      type="button"
                      onClick={() => void handleRevokeGrant(g.id)}
                      className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 hover:bg-red-100"
                    >
                      Revoke
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={(e) => void handleCreateGrant(e)} className="mt-4 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="mh-g-pat" className="block text-xs font-medium text-slate-700">Patient</label>
              <select id="mh-g-pat" required value={gPatientId} onChange={(e) => setGPatientId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                <option value="">Select patient…</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>{p.uhid} · {p.fullName}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="mh-g-grantee" className="block text-xs font-medium text-slate-700">Grantee Doctor User ID</label>
              <input id="mh-g-grantee" required value={gGranteeUserId} onChange={(e) => setGGranteeUserId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
            </div>
            <div>
              <label htmlFor="mh-g-hrs" className="block text-xs font-medium text-slate-700">Duration (1–72h)</label>
              <input id="mh-g-hrs" type="number" min={1} max={72} value={gHours} onChange={(e) => setGHours(Number(e.target.value))} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
            </div>
            <div>
              <label htmlFor="mh-g-just" className="block text-xs font-medium text-slate-700">Justification (&gt;=10 chars)</label>
              <input id="mh-g-just" required minLength={10} value={gJustification} onChange={(e) => setGJustification(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
            </div>
            <div>
              <button type="submit" className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900">
                Issue Break-Glass Grant
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
