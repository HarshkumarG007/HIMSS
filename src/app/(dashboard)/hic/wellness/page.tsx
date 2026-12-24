"use client";

import { useEffect, useState } from "react";
import { HicSubNav } from "@/components/HicSubNav";
import { useDashboardUser } from "@/components/DashboardAuthProvider";

interface PhysioAssessment {
  id: string;
  serviceCategory: string;
  conditionFlags: string[];
  proposedInterventions: string[];
  contraindicationAcked: boolean;
  patient: { uhid: string; fullName: string };
}

interface GroupSession {
  id: string;
  title: string;
  serviceCategory: string;
  status: string;
  scheduledAt: string;
  maxAttendees: number;
  doctor: { name: string };
  attendees: Array<{ id: string; checkedInAt: string | null }>;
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

export default function HicWellnessPage() {
  const user = useDashboardUser();
  const canWriteClinical = user.role === "DOCTOR";
  const [assessments, setAssessments] = useState<PhysioAssessment[]>([]);
  const [sessions, setSessions] = useState<GroupSession[]>([]);
  const [patients, setPatients] = useState<PatientOpt[]>([]);
  const [practitioners, setPractitioners] = useState<PractitionerOpt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Assessment form
  const [asPatientId, setAsPatientId] = useState("");
  const [asCategory, setAsCategory] = useState("YOGA_NATUROPATHY");
  const [asFlags, setAsFlags] = useState("");
  const [asInterventions, setAsInterventions] = useState("");
  const [asNotes, setAsNotes] = useState("");
  const [pendingDigest, setPendingDigest] = useState<string | null>(null);
  const [ackReason, setAckReason] = useState("");

  // Group session form
  const [gsTitle, setGsTitle] = useState("");
  const [gsCategory, setGsCategory] = useState("YOGA_NATUROPATHY");
  const [gsDoctorId, setGsDoctorId] = useState("");
  const [gsScheduled, setGsScheduled] = useState("2027-01-10T09:00");
  const [gsMax, setGsMax] = useState(12);
  const [gsPatientIds, setGsPatientIds] = useState("");
  const [issuedPasses, setIssuedPasses] = useState<Array<{ patientId: string; accessCode: string }>>([]);

  // Check-in form
  const [ciSessionId, setCiSessionId] = useState("");
  const [ciCode, setCiCode] = useState("");

  async function refresh() {
    const [aRes, sRes] = await Promise.all([
      fetch("/api/hic/wellness/assessments"),
      fetch("/api/hic/wellness/group-sessions"),
    ]);
    const [aJson, sJson] = await Promise.all([aRes.json(), sRes.json()]);
    if (!aRes.ok) throw new Error(aJson?.error?.message ?? "Failed to load assessments");
    if (!sRes.ok) throw new Error(sJson?.error?.message ?? "Failed to load sessions");
    setAssessments(aJson.data?.assessments ?? []);
    setSessions(sJson.data?.sessions ?? []);
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [aRes, sRes, pRes, prRes] = await Promise.all([
          fetch("/api/hic/wellness/assessments"),
          fetch("/api/hic/wellness/group-sessions"),
          fetch("/api/patients?limit=50"),
          fetch("/api/practitioners"),
        ]);
        const [aJson, sJson] = await Promise.all([aRes.json(), sRes.json()]);
        if (!aRes.ok) throw new Error(aJson?.error?.message ?? "Failed to load assessments");
        if (!sRes.ok) throw new Error(sJson?.error?.message ?? "Failed to load sessions");
        if (!active) return;
        setAssessments(aJson.data?.assessments ?? []);
        setSessions(sJson.data?.sessions ?? []);
        if (pRes.ok) setPatients((await pRes.json()).data?.patients ?? []);
        if (prRes.ok) setPractitioners((await prRes.json()).data?.practitioners ?? []);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Failed to load wellness module");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function submitAssessment(withAck: boolean) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/hic/wellness/assessments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patientId: asPatientId,
        serviceCategory: asCategory,
        conditionFlags: asFlags.split(",").map((s) => s.trim()).filter(Boolean),
        proposedInterventions: asInterventions.split(",").map((s) => s.trim()).filter(Boolean),
        functionalNotes: asNotes.trim(),
        ...(withAck && pendingDigest
          ? { contraindicationAck: { acknowledged: true, reason: ackReason.trim(), digest: pendingDigest } }
          : {}),
      }),
    });
    const json = await res.json();
    if (res.status === 409 && json?.error?.code === "CONTRAINDICATION_REQUIRES_ACK") {
      setPendingDigest(json.error.details?.digest ?? null);
      setError(json.error.message);
      return;
    }
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to save assessment");
      return;
    }
    setPendingDigest(null);
    setAckReason("");
    setAsFlags("");
    setAsInterventions("");
    setAsNotes("");
    setMessage("Contraindication-screened assessment recorded.");
    await refresh();
  }

  async function handleCreateSession(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setIssuedPasses([]);
    const res = await fetch("/api/hic/wellness/group-sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serviceCategory: gsCategory,
        doctorId: gsDoctorId,
        title: gsTitle.trim(),
        scheduledAt: new Date(gsScheduled).toISOString(),
        maxAttendees: Number(gsMax),
        patientIds: gsPatientIds.split(",").map((s) => s.trim()).filter(Boolean),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to create group session");
      return;
    }
    setIssuedPasses(json.data?.issuedPasses ?? []);
    setGsTitle("");
    setGsPatientIds("");
    setMessage("Group session created (one-time QR passes shown below; only SHA-256 hashes are stored).");
    await refresh();
  }

  async function handleCheckIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/hic/wellness/group-sessions/${encodeURIComponent(ciSessionId)}/check-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessCode: ciCode.trim() }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Check-in failed");
      return;
    }
    setCiCode("");
    setMessage(json.data?.alreadyCheckedIn ? "Attendee already checked in." : "Attendee checked in.");
    await refresh();
  }

  async function handleLock(sessionId: string) {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/hic/wellness/group-sessions/${encodeURIComponent(sessionId)}/lock`, {
      method: "POST",
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to lock roster");
      return;
    }
    setMessage("Group session roster locked.");
    await refresh();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Yoga Therapy, Naturopathy &amp; Physiotherapy
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Deterministic condition-flag contraindication screening and group sessions using
          opaque SHA-256 hashed QR check-in passes with roster locking.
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
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Contraindication-Screened Assessments ({assessments.length})
          </h2>
          {assessments.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No assessments recorded yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {assessments.map((a) => (
                <li key={a.id} className="py-2.5">
                  <p className="font-medium text-slate-900">
                    {a.patient.uhid} — {a.serviceCategory}
                  </p>
                  <p className="text-xs text-slate-500">
                    Flags: {a.conditionFlags.join(", ") || "None"} · Interventions:{" "}
                    {a.proposedInterventions.join(", ")}
                    {a.contraindicationAcked ? " · Ack recorded" : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {canWriteClinical && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitAssessment(false);
              }}
              className="mt-4 space-y-3 border-t border-slate-200 pt-4"
            >
              <h3 className="text-sm font-semibold text-slate-800">New Wellness / Physio Assessment</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="wel-as-pat" className="block text-xs font-medium text-slate-700">Patient</label>
                  <select id="wel-as-pat" required value={asPatientId} onChange={(e) => setAsPatientId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                    <option value="">Select patient…</option>
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>{p.uhid} · {p.fullName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="wel-as-cat" className="block text-xs font-medium text-slate-700">Service Category</label>
                  <select id="wel-as-cat" value={asCategory} onChange={(e) => setAsCategory(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                    <option value="YOGA_NATUROPATHY">YOGA_NATUROPATHY</option>
                    <option value="PHYSIOTHERAPY_REHAB">PHYSIOTHERAPY_REHAB</option>
                    <option value="LIFESTYLE_MANAGEMENT">LIFESTYLE_MANAGEMENT</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="wel-as-flags" className="block text-xs font-medium text-slate-700">Condition Flags (CSV)</label>
                <input id="wel-as-flags" placeholder="glaucoma, pregnancy" value={asFlags} onChange={(e) => setAsFlags(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="wel-as-intv" className="block text-xs font-medium text-slate-700">Proposed Interventions (CSV)</label>
                <input id="wel-as-intv" required placeholder="gentle pranayama" value={asInterventions} onChange={(e) => setAsInterventions(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="wel-as-notes" className="block text-xs font-medium text-slate-700">Functional Notes</label>
                <textarea id="wel-as-notes" rows={2} required minLength={3} value={asNotes} onChange={(e) => setAsNotes(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <button type="submit" className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
                Screen &amp; Save Assessment
              </button>

              {pendingDigest && (
                <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
                  <p className="text-xs font-semibold text-amber-950">Contraindication Acknowledgement Required</p>
                  <label htmlFor="wel-ack-reason" className="block text-xs font-medium text-slate-700">Practitioner Reason (&gt;=8 chars)</label>
                  <input id="wel-ack-reason" value={ackReason} onChange={(e) => setAckReason(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm" />
                  <button type="button" onClick={() => void submitAssessment(true)} className="rounded bg-amber-800 px-3 py-1 text-xs font-semibold text-white">
                    Acknowledge &amp; Save
                  </button>
                </div>
              )}
            </form>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Group Therapy Sessions ({sessions.length})
          </h2>
          {sessions.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No group sessions scheduled yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {sessions.map((s) => (
                <li key={s.id} className="py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{s.title}</span>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                        {s.status}
                      </span>
                      {s.status === "SCHEDULED" && (
                        <button
                          type="button"
                          onClick={() => void handleLock(s.id)}
                          className="rounded border border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Lock Roster
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">
                    {s.doctor.name} · {s.attendees.filter((a) => a.checkedInAt).length}/
                    {s.attendees.length} checked in (cap {s.maxAttendees})
                  </p>
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={(e) => void handleCreateSession(e)} className="mt-4 space-y-3 border-t border-slate-200 pt-4">
            <h3 className="text-sm font-semibold text-slate-800">Schedule Group Session</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="wel-gs-title" className="block text-xs font-medium text-slate-700">Title</label>
                <input id="wel-gs-title" required minLength={3} value={gsTitle} onChange={(e) => setGsTitle(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="wel-gs-doc" className="block text-xs font-medium text-slate-700">Lead Practitioner</label>
                <select id="wel-gs-doc" required value={gsDoctorId} onChange={(e) => setGsDoctorId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                  <option value="">Select practitioner…</option>
                  {practitioners.map((d) => (
                    <option key={d.id} value={d.id}>{d.name} ({d.practitionerType})</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="wel-gs-cat" className="block text-xs font-medium text-slate-700">Category</label>
                <select id="wel-gs-cat" value={gsCategory} onChange={(e) => setGsCategory(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                  <option value="YOGA_NATUROPATHY">YOGA_NATUROPATHY</option>
                  <option value="PHYSIOTHERAPY_REHAB">PHYSIOTHERAPY_REHAB</option>
                  <option value="LIFESTYLE_MANAGEMENT">LIFESTYLE_MANAGEMENT</option>
                </select>
              </div>
              <div>
                <label htmlFor="wel-gs-sched" className="block text-xs font-medium text-slate-700">Scheduled At</label>
                <input id="wel-gs-sched" type="datetime-local" required value={gsScheduled} onChange={(e) => setGsScheduled(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="wel-gs-max" className="block text-xs font-medium text-slate-700">Max Attendees</label>
                <input id="wel-gs-max" type="number" min={1} max={100} value={gsMax} onChange={(e) => setGsMax(Number(e.target.value))} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="wel-gs-pats" className="block text-xs font-medium text-slate-700">Patient IDs (CSV)</label>
                <input id="wel-gs-pats" placeholder="pat_1, pat_2" value={gsPatientIds} onChange={(e) => setGsPatientIds(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
            </div>
            <button type="submit" className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
              Create Session &amp; Issue QR Passes
            </button>
          </form>

          {issuedPasses.length > 0 && (
            <div className="mt-3 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950">
              <p className="font-semibold">One-Time QR Check-In Passes (copy now — not stored in plaintext):</p>
              <ul className="mt-1 space-y-1 font-mono">
                {issuedPasses.map((p) => (
                  <li key={p.patientId}>{p.patientId}: {p.accessCode}</li>
                ))}
              </ul>
            </div>
          )}

          {sessions.length > 0 && (
            <form onSubmit={(e) => void handleCheckIn(e)} className="mt-4 space-y-2 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold text-slate-800">QR Pass Check-In</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label htmlFor="wel-ci-sess" className="block text-xs font-medium text-slate-700">Session</label>
                  <select id="wel-ci-sess" required value={ciSessionId} onChange={(e) => setCiSessionId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm">
                    <option value="">Select session…</option>
                    {sessions.map((s) => (
                      <option key={s.id} value={s.id}>{s.title} ({s.status})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="wel-ci-code" className="block text-xs font-medium text-slate-700">Access Code</label>
                  <input id="wel-ci-code" required minLength={16} value={ciCode} onChange={(e) => setCiCode(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs" />
                </div>
              </div>
              <button type="submit" className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900">
                Check In Attendee
              </button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
