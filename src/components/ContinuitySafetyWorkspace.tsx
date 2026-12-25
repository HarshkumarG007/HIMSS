"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  HeartHandshake,
  ShieldAlert,
} from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { useDashboardUser } from "./DashboardAuthProvider";
import { formatDateTime } from "@/lib/format";
import { StatusBadge } from "./StatusBadge";

interface AlertEventRow {
  id: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string;
  note: string | null;
  createdAt: string;
  actor: { name: string; role: string };
}

interface AlertRow {
  id: string;
  sourceKind: string;
  severity: "WARNING" | "CRITICAL";
  code: string;
  message: string;
  status: string;
  version: number;
  owner: { id: string; name: string; role: string } | null;
  escalationNote: string | null;
  acknowledgementNote: string | null;
  slaDueAt: string | null;
  createdAt: string;
  patient: { id: string; uhid: string; fullName: string };
  events: AlertEventRow[];
}

interface ContinuityRow {
  patientId: string;
  uhid: string;
  fullName: string;
  openCriticalAlertCount: number;
  needsAttention: boolean;
  completionPct: number;
  stages: Record<string, string>;
}

interface OutcomeRow {
  id: string;
  painScore: number;
  feverReported: boolean;
  breathingDifficulty: boolean;
  woundConcern: boolean;
  medAdherence: string;
  escalationTriggered: boolean;
  linkedAlertId: string | null;
  reportedAt: string;
  patient: { id: string; uhid: string; fullName: string };
}

type TabKey = "alerts" | "scorecard" | "outcomes";

export function ContinuitySafetyWorkspace() {
  const { role } = useDashboardUser();
  const canContinuity = ["DOCTOR", "NURSE"].includes(role);
  const [tab, setTab] = useState<TabKey>("alerts");

  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [criticalOpenCount, setCriticalOpenCount] = useState(0);
  const [scorecardRows, setScorecardRows] = useState<ContinuityRow[]>([]);
  const [needsAttentionCount, setNeedsAttentionCount] = useState(0);
  const [avgCompletionPct, setAvgCompletionPct] = useState(0);
  const [outcomes, setOutcomes] = useState<OutcomeRow[]>([]);

  const [ackNotes, setAckNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [proPatientId, setProPatientId] = useState("");
  const [painScore, setPainScore] = useState("2");
  const [fever, setFever] = useState(false);
  const [breathing, setBreathing] = useState(false);
  const [wound, setWound] = useState(false);
  const [adherence, setAdherence] = useState<"AS_PRESCRIBED" | "MISSED_DOSES" | "STOPPED">("AS_PRESCRIBED");

  const loadAll = useCallback(() => {
    apiFetch<{ alerts: AlertRow[]; openCount: number; criticalOpenCount: number }>("/api/clinical/alerts")
      .then((res) => {
        setAlerts(res.alerts);
        setOpenCount(res.openCount);
        setCriticalOpenCount(res.criticalOpenCount);
      })
      .catch(() => {});

    if (canContinuity) {
      apiFetch<{ rows: ContinuityRow[]; needsAttentionCount: number; avgCompletionPct: number }>("/api/continuity/scorecard")
        .then((res) => {
          setScorecardRows(res.rows);
          setNeedsAttentionCount(res.needsAttentionCount);
          setAvgCompletionPct(res.avgCompletionPct);
        })
        .catch(() => {});
      apiFetch<{ outcomes: OutcomeRow[] }>("/api/continuity/outcomes")
        .then((res) => setOutcomes(res.outcomes))
        .catch(() => {});
    }
  }, [canContinuity]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleAck(alert: AlertRow, action: "ACKNOWLEDGED" | "DISMISSED") {
    const note = (ackNotes[alert.id] ?? "").trim();
    if (note.length < 5) {
      setError("Enter an acknowledgement note (>= 5 characters) before closing this alert.");
      return;
    }
    setError(null);
    try {
      await apiFetch(`/api/clinical/alerts/${alert.id}/acknowledge`, {
        method: "POST",
        body: JSON.stringify({
          action,
          expectedVersion: alert.version,
          acknowledgementNote: note,
        }),
      });
      setNotice(`Alert marked ${action}.`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to close alert.");
    }
  }

  async function handleEscalate(alert: AlertRow) {
    const note = (ackNotes[alert.id] ?? "Escalated for urgent senior clinician review").trim();
    setError(null);
    try {
      await apiFetch(`/api/clinical/alerts/${alert.id}/escalate`, {
        method: "POST",
        body: JSON.stringify({
          expectedVersion: alert.version,
          escalationNote: note.length >= 5 ? note : "Escalated for senior review",
        }),
      });
      setNotice("Alert escalated.");
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to escalate alert.");
    }
  }

  async function handleSubmitPro(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch<{ redFlag: { escalationTriggered: boolean } }>("/api/continuity/outcomes", {
        method: "POST",
        body: JSON.stringify({
          patientId: proPatientId.trim(),
          painScore: Number(painScore),
          feverReported: fever,
          breathingDifficulty: breathing,
          woundConcern: wound,
          medAdherence: adherence,
        }),
      });
      setNotice(
        res.redFlag.escalationTriggered
          ? "Check-in saved — RED FLAG triggered and linked ClinicalAlert created!"
          : "Post-discharge check-in saved (no red-flag escalation triggered)."
      );
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record recovery check-in.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <HeartHandshake className="h-6 w-6 text-teal-700" aria-hidden="true" />
          Patient Safety &amp; Continuity Center
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Persistent ClinicalAlert acknowledgement queue, &ldquo;Patient Never Gets Lost&rdquo; continuity
          scorecard, and post-discharge recovery check-ins (zero autonomous diagnosis; MH notes excluded).
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium uppercase text-slate-500">Open Alerts</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{openCount}</p>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50/70 p-4">
          <p className="text-xs font-medium uppercase text-red-800">Critical Unacked</p>
          <p className="mt-1 text-2xl font-bold text-red-900">{criticalOpenCount}</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
          <p className="text-xs font-medium uppercase text-amber-900">Need Attention</p>
          <p className="mt-1 text-2xl font-bold text-amber-950">{canContinuity ? needsAttentionCount : "—"}</p>
        </div>
        <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-4">
          <p className="text-xs font-medium uppercase text-teal-900">Avg Journey Complete</p>
          <p className="mt-1 text-2xl font-bold text-teal-950">{canContinuity ? `${avgCompletionPct}%` : "—"}</p>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        <button type="button" onClick={() => setTab("alerts")} className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "alerts" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>
          Safety Alerts ({alerts.length})
        </button>
        {canContinuity && (
          <button type="button" onClick={() => setTab("scorecard")} className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "scorecard" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>
            Patient Never Gets Lost ({scorecardRows.length})
          </button>
        )}
        {canContinuity && (
          <button type="button" onClick={() => setTab("outcomes")} className={`rounded-lg px-3.5 py-2 text-sm font-medium ${tab === "outcomes" ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>
            Post-Discharge Check-ins ({outcomes.length})
          </button>
        )}
      </div>

      {tab === "alerts" && (
        <section className="space-y-3">
          {alerts.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">
              No clinical alerts logged in this facility yet.
            </p>
          ) : (
            alerts.map((a) => (
              <article key={a.id} className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {a.severity === "CRITICAL" ? (
                      <AlertOctagon className="h-4 w-4 text-red-700" aria-hidden="true" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-amber-700" aria-hidden="true" />
                    )}
                    <span className="font-bold text-slate-900">
                      [{a.severity}] {a.code}
                    </span>
                    <span className="text-slate-600">
                      {a.patient.fullName} ({a.patient.uhid}) · {a.sourceKind}
                    </span>
                  </div>
                  <StatusBadge status={a.status} />
                </div>
                <p className="mt-1.5 text-sm text-slate-800">{a.message}</p>
                <p className="mt-1 text-slate-500">
                  v{a.version} · Owner: {a.owner ? `${a.owner.name} (${a.owner.role})` : "Unassigned monitor queue"} · Created {formatDateTime(a.createdAt)}
                </p>
                {a.events && a.events.length > 0 && (
                  <ul className="mt-2 space-y-1 rounded bg-slate-50 p-2 text-[11px] text-slate-700">
                    {a.events.map((ev) => (
                      <li key={ev.id}>
                        <span className="font-semibold">{ev.eventType}</span> ({ev.toStatus}) by {ev.actor.name} — {ev.note ?? "—"}
                      </li>
                    ))}
                  </ul>
                )}
                {(a.status === "OPEN" || a.status === "ESCALATED") ? (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <input
                      value={ackNotes[a.id] ?? ""}
                      onChange={(e) => setAckNotes((prev) => ({ ...prev, [a.id]: e.target.value }))}
                      placeholder="Clinician note (>= 5 chars required to close)"
                      className="flex-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <button type="button" onClick={() => handleEscalate(a)} className="rounded border border-amber-400 bg-amber-50 px-3 py-1.5 font-medium text-amber-900">
                      Escalate
                    </button>
                    <button type="button" onClick={() => handleAck(a, "ACKNOWLEDGED")} className="rounded bg-teal-700 px-3 py-1.5 font-medium text-white">
                      Acknowledge
                    </button>
                    <button type="button" onClick={() => handleAck(a, "DISMISSED")} className="rounded bg-slate-700 px-3 py-1.5 font-medium text-white">
                      Dismiss
                    </button>
                  </div>
                ) : (
                  a.acknowledgementNote && (
                    <p className="mt-2 rounded bg-slate-50 px-2.5 py-1.5 text-slate-700">
                      Closure note: {a.acknowledgementNote}
                    </p>
                  )
                )}
              </article>
            ))
          )}
        </section>
      )}

      {tab === "scorecard" && canContinuity && (
        <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Patient</th>
                <th className="px-3 py-2.5">Consult</th>
                <th className="px-3 py-2.5">Diagnostics</th>
                <th className="px-3 py-2.5">Plan/Rx</th>
                <th className="px-3 py-2.5">Follow-Up</th>
                <th className="px-3 py-2.5">Recovery</th>
                <th className="px-3 py-2.5">Complete</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {scorecardRows.map((r) => (
                <tr key={r.patientId} className={r.needsAttention ? "bg-amber-50/40" : ""}>
                  <td className="px-3 py-2 font-medium text-slate-900">
                    {r.fullName} <span className="font-mono text-slate-500">({r.uhid})</span>
                    {r.openCriticalAlertCount > 0 && (
                      <span className="ml-1.5 rounded bg-red-100 px-1.5 py-0.5 font-semibold text-red-800">
                        {r.openCriticalAlertCount} CRIT
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2"><StatusBadge status={r.stages.CONSULTATION} /></td>
                  <td className="px-3 py-2"><StatusBadge status={r.stages.DIAGNOSTICS} /></td>
                  <td className="px-3 py-2"><StatusBadge status={r.stages.TREATMENT_PLAN} /></td>
                  <td className="px-3 py-2"><StatusBadge status={r.stages.FOLLOW_UP} /></td>
                  <td className="px-3 py-2"><StatusBadge status={r.stages.RECOVERY_CHECKIN} /></td>
                  <td className="px-3 py-2 font-semibold">{r.completionPct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {tab === "outcomes" && canContinuity && (
        <div className="space-y-4">
          <form onSubmit={handleSubmitPro} className="rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Record Post-Discharge Recovery Check-in</h2>
            <p className="mt-0.5 text-slate-600">
              Pain &gt;= 8/10, breathing difficulty, or fever + wound concern automatically creates a CRITICAL ClinicalAlert.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-4">
              <input required value={proPatientId} onChange={(e) => setProPatientId(e.target.value)} placeholder="Patient ID" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <label className="text-slate-700">Pain (0-10)<input type="number" min={0} max={10} value={painScore} onChange={(e) => setPainScore(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" /></label>
              <label className="text-slate-700">Medication Adherence
                <select value={adherence} onChange={(e) => setAdherence(e.target.value as "AS_PRESCRIBED" | "MISSED_DOSES" | "STOPPED")} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm">
                  <option value="AS_PRESCRIBED">As Prescribed</option>
                  <option value="MISSED_DOSES">Missed Doses</option>
                  <option value="STOPPED">Stopped</option>
                </select>
              </label>
              <button type="submit" className="self-end rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white">Submit Check-in</button>
            </div>
            <div className="mt-3 flex flex-wrap gap-4">
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={fever} onChange={(e) => setFever(e.target.checked)} />Fever reported</label>
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={breathing} onChange={(e) => setBreathing(e.target.checked)} />Breathing difficulty</label>
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={wound} onChange={(e) => setWound(e.target.checked)} />Wound concern</label>
            </div>
          </form>

          <div className="space-y-2 text-xs">
            {outcomes.map((o) => (
              <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3">
                <div>
                  <p className="font-semibold text-slate-900">{o.patient.fullName} ({o.patient.uhid}) · Pain {o.painScore}/10</p>
                  <p className="text-slate-600">Adherence: {o.medAdherence} · Fever: {String(o.feverReported)} · Breathing: {String(o.breathingDifficulty)} · Wound: {String(o.woundConcern)}</p>
                </div>
                <StatusBadge status={o.escalationTriggered ? "ESCALATED" : "COMPLETED"} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
