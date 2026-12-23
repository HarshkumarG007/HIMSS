"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ListOrdered,
  MonitorSmartphone,
  PauseCircle,
  Play,
  RefreshCw,
  ShieldAlert,
  Ticket,
  UserCheck,
  Volume2,
} from "lucide-react";
import { useDashboardUser } from "./DashboardAuthProvider";
import { StatusBadge } from "./StatusBadge";
import { apiFetch } from "@/lib/client-api";

interface SessionSummary {
  id: string;
  serviceDateLocal: string;
  timezone: string;
  status: string;
  tokenPrefix: string;
  lastTokenSeq: number;
  avgConsultSeconds: number;
  delayMinutes: number;
  consecutiveOnsiteServed: number;
  version: number;
  department: { id: string; code: string; name: string };
  doctor: { id: string; name: string; speciality: string };
  room: { id: string; code: string; name: string } | null;
  counts: {
    issued: number;
    waiting: number;
    onHold: number;
    active: number;
    completed: number;
    emergencyWaiting: number;
  };
}

interface PatientBrief {
  id: string;
  uhid: string;
  fullName: string;
  phone?: string;
}

interface QueueTokenItem {
  id: string;
  tokenSeq: number;
  tokenDisplay: string;
  status: string;
  channel: string;
  visitType: string;
  priorityBand: string;
  isEmergency?: boolean;
  checkedInAt?: string | null;
  patient: PatientBrief;
  eta?: { position: number; minMinutes: number; maxMinutes: number };
}

interface QueueSnapshot {
  etag: string;
  version: number;
  maxConsecutiveOnsite: number;
  session: {
    id: string;
    serviceDateLocal: string;
    timezone: string;
    status: string;
    tokenPrefix: string;
    lastTokenSeq: number;
    avgConsultSeconds: number;
    delayMinutes: number;
    consecutiveOnsiteServed: number;
    department: { id: string; code: string; name: string };
    doctor: { id: string; name: string; speciality: string };
    room: { id: string; code: string; name: string } | null;
  };
  activeToken: {
    id: string;
    tokenDisplay: string;
    status: string;
    priorityBand: string;
    isEmergency: boolean;
    patient: PatientBrief;
  } | null;
  waitingOrdered: QueueTokenItem[];
  issuedTokens: QueueTokenItem[];
  onHoldTokens: QueueTokenItem[];
  counts: {
    issued: number;
    waiting: number;
    onHold: number;
    inConsultation: number;
    completed: number;
    noShow: number;
    cancelled: number;
  };
}

interface SlotOption {
  id: string;
  serviceDateLocal: string;
  startAt: string;
  endAt: string;
  effectiveCapacity: number;
  onsiteBooked: number;
  followupBooked: number;
  remoteBooked: number;
  sharedBooked: number;
  status: string;
  doctor: { id: string; name: string; department: string };
  department: { id: string; code: string; name: string };
}

interface KioskRow {
  id: string;
  deviceCode: string;
  label: string;
  active: boolean;
  lastSeenAt: string | null;
  revokedAt: string | null;
  department: { id: string; code: string; name: string } | null;
}

interface DeptOption {
  id: string;
  code: string;
  name: string;
}

type TabKey = "queue" | "issue" | "kiosks";

function todayLocalIstFallback(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function makeClientKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `ui-${globalThis.crypto.randomUUID()}`;
  }
  return `ui-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function QueueCommandCenter() {
  const user = useDashboardUser();
  const isAdmin = user.role === "ADMIN";
  const canIssue = user.role === "ADMIN" || user.role === "RECEPTION";
  const canEscalate = user.role === "ADMIN" || user.role === "DOCTOR";

  const [tab, setTab] = useState<TabKey>("queue");
  const [selectedDate, setSelectedDate] = useState(todayLocalIstFallback);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>("");
  const [snapshot, setSnapshot] = useState<QueueSnapshot | null>(null);
  const [notModifiedHits, setNotModifiedHits] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Escalation modal state (DOCTOR / ADMIN only)
  const [escalateTarget, setEscalateTarget] = useState<QueueTokenItem | null>(null);
  const [escalateReason, setEscalateReason] = useState("");

  // Issue Token state (RECEPTION / ADMIN)
  const [slots, setSlots] = useState<SlotOption[]>([]);
  const [patients, setPatients] = useState<PatientBrief[]>([]);
  const [issueForm, setIssueForm] = useState({
    slotId: "",
    patientId: "",
    visitType: "NEW" as "NEW" | "FOLLOW_UP",
    reason: "OPD Consultation",
    autoCheckIn: true,
  });
  const [issuedResult, setIssuedResult] = useState<{
    tokenDisplay: string;
    accessCodeOnce: string | null;
    replayed: boolean;
  } | null>(null);

  // Kiosk Admin state (ADMIN only)
  const [kiosks, setKiosks] = useState<KioskRow[]>([]);
  const [departments, setDepartments] = useState<DeptOption[]>([]);
  const [kioskForm, setKioskForm] = useState({
    deviceCode: "",
    label: "",
    departmentId: "",
  });
  const [kioskPlainToken, setKioskPlainToken] = useState<string | null>(null);

  const etagRef = useRef<string | null>(null);
  const activeSessionRef = useRef<string>("");

  const fetchSessions = useCallback(async (date: string) => {
    const res = await apiFetch<{
      serviceDateLocal: string;
      timezone: string;
      sessions: SessionSummary[];
    }>(`/api/queue/sessions?date=${encodeURIComponent(date)}`);
    return res.sessions;
  }, []);

  const pollSnapshot = useCallback(async (sessionId: string, forceFresh = false) => {
    if (!sessionId) {
      setSnapshot(null);
      return;
    }
    const headers: HeadersInit = {};
    if (!forceFresh && etagRef.current && activeSessionRef.current === sessionId) {
      headers["If-None-Match"] = etagRef.current;
    }
    const res = await fetch(`/api/queue/sessions/${encodeURIComponent(sessionId)}`, {
      method: "GET",
      headers,
      cache: "no-store",
    });
    if (res.status === 304) {
      setNotModifiedHits((n) => n + 1);
      return;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error?.message ?? "Failed loading queue session snapshot");
    }
    const json = (await res.json()) as { data: QueueSnapshot };
    etagRef.current = res.headers.get("ETag") ?? json.data.etag;
    activeSessionRef.current = sessionId;
    setSnapshot(json.data);
  }, []);

  const refreshAll = useCallback(
    async (forceFresh = true) => {
      try {
        const list = await fetchSessions(selectedDate);
        setSessions(list);
        const targetId =
          selectedSessionId && list.some((s) => s.id === selectedSessionId)
            ? selectedSessionId
            : list[0]?.id ?? "";
        if (targetId !== selectedSessionId) {
          etagRef.current = null;
          setSelectedSessionId(targetId);
        }
        if (targetId) {
          await pollSnapshot(targetId, forceFresh);
        } else {
          setSnapshot(null);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed refreshing queue center");
      }
    },
    [selectedDate, selectedSessionId, fetchSessions, pollSnapshot]
  );

  // Initial + date-change load (cancellation-guarded; avoids synchronous setState warning)
  useEffect(() => {
    let cancelled = false;
    fetchSessions(selectedDate)
      .then(async (list) => {
        if (cancelled) return;
        setSessions(list);
        const firstId = list[0]?.id ?? "";
        etagRef.current = null;
        activeSessionRef.current = firstId;
        setSelectedSessionId(firstId);
        if (firstId) {
          await pollSnapshot(firstId, true);
        } else {
          setSnapshot(null);
        }
        if (!cancelled) setError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed loading queue sessions");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDate, fetchSessions, pollSnapshot]);

  // Smart ETag / 304 polling (4s active, automatically paused when document.hidden)
  useEffect(() => {
    if (!selectedSessionId) return;
    let active = true;

    const tick = () => {
      if (!active || document.hidden) return;
      void pollSnapshot(selectedSessionId, false).catch(() => {
        // Silent transient poll retry; manual refresh/actions surface errors explicitly
      });
    };

    const timer = window.setInterval(tick, 4000);
    const onVisibility = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [selectedSessionId, pollSnapshot]);

  // Load Issue Token options when tab opens
  useEffect(() => {
    if (tab !== "issue" || !canIssue) return;
    let cancelled = false;
    Promise.all([
      apiFetch<{ slots: SlotOption[] }>(`/api/scheduling/slots?date=${encodeURIComponent(selectedDate)}`),
      apiFetch<{ patients: PatientBrief[] }>("/api/patients?limit=50"),
    ])
      .then(([slotRes, patRes]) => {
        if (cancelled) return;
        const openSlots = slotRes.slots.filter((s) => s.status === "OPEN");
        setSlots(openSlots);
        setPatients(patRes.patients);
        setIssueForm((f) => ({
          ...f,
          slotId: f.slotId && openSlots.some((s) => s.id === f.slotId) ? f.slotId : openSlots[0]?.id ?? "",
          patientId: f.patientId && patRes.patients.some((p) => p.id === f.patientId) ? f.patientId : patRes.patients[0]?.id ?? "",
        }));
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed loading slots/patients");
      });
    return () => {
      cancelled = true;
    };
  }, [tab, canIssue, selectedDate]);

  // Load Kiosk Devices when tab opens
  useEffect(() => {
    if (tab !== "kiosks" || !isAdmin) return;
    let cancelled = false;
    Promise.all([
      apiFetch<{ devices: KioskRow[] }>("/api/kiosks"),
      apiFetch<{ departments: DeptOption[] }>("/api/scheduling/departments"),
    ])
      .then(([devRes, deptRes]) => {
        if (cancelled) return;
        setKiosks(devRes.devices);
        setDepartments(deptRes.departments);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed loading kiosks");
      });
    return () => {
      cancelled = true;
    };
  }, [tab, isAdmin]);

  // Close Escalate dialog on Escape
  useEffect(() => {
    if (!escalateTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEscalateTarget(null);
        setEscalateReason("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [escalateTarget]);

  async function handleSelectSession(sessionId: string) {
    setSelectedSessionId(sessionId);
    etagRef.current = null;
    activeSessionRef.current = sessionId;
    setError(null);
    setBusy(true);
    try {
      await pollSnapshot(sessionId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed loading queue snapshot");
    } finally {
      setBusy(false);
    }
  }

  async function handleCallNext() {
    if (!selectedSessionId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ called: { tokenDisplay: string; priorityBand: string } | null }>(
        `/api/queue/sessions/${encodeURIComponent(selectedSessionId)}/call-next`,
        { method: "POST" }
      );
      setNotice(
        res.called
          ? `Called ${res.called.tokenDisplay} (${res.called.priorityBand.replace(/_/g, " ")}).`
          : "No waiting tokens currently eligible."
      );
      await refreshAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed calling next token");
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckIn(tokenId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ token: { tokenDisplay: string } }>(
        `/api/tokens/${encodeURIComponent(tokenId)}/check-in`,
        { method: "POST" }
      );
      setNotice(`Checked in ${res.token.tokenDisplay} into waiting queue.`);
      await refreshAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed checking in token");
    } finally {
      setBusy(false);
    }
  }

  async function handleTransition(
    tokenId: string,
    action: "RECALL" | "HOLD" | "RESUME" | "START_CONSULT" | "COMPLETE" | "ESCALATE" | "NO_SHOW" | "CANCEL",
    reason?: string
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ token: { tokenDisplay: string; status: string } }>(
        `/api/tokens/${encodeURIComponent(tokenId)}/transition`,
        {
          method: "POST",
          body: JSON.stringify({ action, ...(reason ? { reason } : {}) }),
        }
      );
      setNotice(`${res.token.tokenDisplay}: ${action.replace(/_/g, " ")} completed.`);
      setEscalateTarget(null);
      setEscalateReason("");
      await refreshAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed updating token");
    } finally {
      setBusy(false);
    }
  }

  async function handleIssueToken(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    setIssuedResult(null);
    try {
      const res = await apiFetch<{
        replayed: boolean;
        token: { tokenDisplay: string };
        accessCodeOnce: string | null;
      }>("/api/tokens/issue", {
        method: "POST",
        body: JSON.stringify({
          slotId: issueForm.slotId,
          patientId: issueForm.patientId,
          visitType: issueForm.visitType,
          channel: "RECEPTION",
          reason: issueForm.reason,
          autoCheckIn: issueForm.autoCheckIn,
          idempotencyKey: makeClientKey(),
        }),
      });
      setIssuedResult({
        tokenDisplay: res.token.tokenDisplay,
        accessCodeOnce: res.accessCodeOnce,
        replayed: res.replayed,
      });
      setNotice(`Issued token ${res.token.tokenDisplay}.`);
      await refreshAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed issuing token");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateKiosk(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    setKioskPlainToken(null);
    try {
      const res = await apiFetch<{ device: KioskRow; plainTokenOnce: string }>(
        "/api/kiosks",
        {
          method: "POST",
          body: JSON.stringify({
            deviceCode: kioskForm.deviceCode,
            label: kioskForm.label,
            departmentId: kioskForm.departmentId || null,
          }),
        }
      );
      setKioskPlainToken(res.plainTokenOnce);
      setKioskForm({ deviceCode: "", label: "", departmentId: "" });
      const devRes = await apiFetch<{ devices: KioskRow[] }>("/api/kiosks");
      setKiosks(devRes.devices);
      setNotice(`Registered kiosk ${res.device.deviceCode}. Copy the device token now — it will not be shown again.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed registering kiosk");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeKiosk(deviceId: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/kiosks/${encodeURIComponent(deviceId)}/revoke`, { method: "POST" });
      const devRes = await apiFetch<{ devices: KioskRow[] }>("/api/kiosks");
      setKiosks(devRes.devices);
      setNotice("Kiosk device token revoked immediately.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed revoking kiosk");
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ key: TabKey; label: string; show: boolean }> = [
    { key: "queue", label: "Queue Console", show: true },
    { key: "issue", label: "Issue Token", show: canIssue },
    { key: "kiosks", label: "Kiosk Devices", show: isAdmin },
  ];

  const totalWaiting = sessions.reduce((acc, s) => acc + s.counts.waiting, 0);
  const totalIssued = sessions.reduce((acc, s) => acc + s.counts.issued, 0);
  const totalEmergency = sessions.reduce((acc, s) => acc + s.counts.emergencyWaiting, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
            <ListOrdered className="h-6 w-6 text-teal-700" aria-hidden="true" />
            <span>OPD Queue Command Center</span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Hybrid anti-starvation calling (ADR-030) · ETag/304 smart polling ({notModifiedHits} cached 304 hits).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="queue-date" className="text-xs font-medium text-slate-600">
            Date
          </label>
          <input
            id="queue-date"
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void refreshAll(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div aria-live="polite" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Active Sessions</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{sessions.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Waiting Now</p>
          <p className="mt-1 text-2xl font-bold text-amber-800">{totalWaiting}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Not Checked In</p>
          <p className="mt-1 text-2xl font-bold text-blue-800">{totalIssued}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Emergency Priority</p>
          <p className="mt-1 text-2xl font-bold text-red-700">{totalEmergency}</p>
        </div>
      </div>

      <div role="tablist" aria-label="Queue sections" className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.key}
              role="tab"
              type="button"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                tab === t.key
                  ? "bg-teal-700 text-white"
                  : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
              }`}
            >
              {t.label}
            </button>
          ))}
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading live queue sessions…</p>
      ) : tab === "queue" ? (
        <section className="space-y-5">
          {sessions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
              No queue sessions found for {selectedDate}. Generate daily slots in{" "}
              <span className="font-semibold text-teal-800">Schedule &amp; Capacity</span> first.
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <label htmlFor="session-select" className="text-sm font-medium text-slate-700">
                  Doctor Queue Session
                </label>
                <select
                  id="session-select"
                  value={selectedSessionId}
                  onChange={(e) => void handleSelectSession(e.target.value)}
                  className="max-w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 sm:max-w-md"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.doctor.name} · {s.department.code} ({s.counts.waiting} waiting / {s.counts.issued} pending)
                    </option>
                  ))}
                </select>
              </div>

              {snapshot && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                  {/* Now Serving Card */}
                  <div className="rounded-xl border border-teal-200 bg-white p-5 shadow-sm">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold uppercase tracking-wide text-teal-800">
                        Now Serving
                      </h2>
                      <span className="text-xs text-slate-500">v{snapshot.version}</span>
                    </div>
                    {snapshot.activeToken ? (
                      <div className="mt-3 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-3xl font-extrabold text-slate-900">
                            {snapshot.activeToken.tokenDisplay}
                          </span>
                          <StatusBadge status={snapshot.activeToken.status} />
                        </div>
                        <div className="text-sm text-slate-700">
                          <p className="font-semibold">{snapshot.activeToken.patient.fullName}</p>
                          <p className="text-xs text-slate-500">{snapshot.activeToken.patient.uhid}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {snapshot.activeToken.status === "CALLED" && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleTransition(snapshot.activeToken!.id, "START_CONSULT")}
                                className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                              >
                                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                Start Consult
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleTransition(snapshot.activeToken!.id, "RECALL")}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                              >
                                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                                Recall
                              </button>
                            </>
                          )}
                          {snapshot.activeToken.status === "IN_CONSULTATION" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleTransition(snapshot.activeToken!.id, "COMPLETE")}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Complete
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleTransition(snapshot.activeToken!.id, "HOLD")}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                          >
                            <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            Hold
                          </button>
                          {snapshot.activeToken.status === "CALLED" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleTransition(snapshot.activeToken!.id, "NO_SHOW")}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-60"
                            >
                              No-Show
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="mt-3 text-sm text-slate-500">No active token called yet.</p>
                    )}

                    <div className="mt-5 border-t border-slate-100 pt-4">
                      <button
                        type="button"
                        disabled={busy || snapshot.waitingOrdered.length === 0}
                        onClick={() => void handleCallNext()}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
                      >
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                        Call Next Token
                      </button>
                      <p className="mt-2 text-center text-xs text-slate-500">
                        Onsite streak: {snapshot.session.consecutiveOnsiteServed} / {snapshot.maxConsecutiveOnsite}
                      </p>
                    </div>
                  </div>

                  {/* Ordered Waiting Queue */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-base font-semibold text-slate-900">
                        Waiting Queue (Fairness Ranked)
                      </h2>
                      <span className="text-xs text-slate-500">
                        {snapshot.waitingOrdered.length} waiting
                      </span>
                    </div>
                    <div className="mt-3 overflow-x-auto">
                      <table className="min-w-full divide-y divide-slate-200 text-sm">
                        <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-600">
                          <tr>
                            <th className="px-3 py-2">Token</th>
                            <th className="px-3 py-2">Patient</th>
                            <th className="px-3 py-2">Priority</th>
                            <th className="px-3 py-2">ETA</th>
                            <th className="px-3 py-2">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {snapshot.waitingOrdered.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                                Queue is currently empty.
                              </td>
                            </tr>
                          ) : (
                            snapshot.waitingOrdered.map((tok) => (
                              <tr key={tok.id}>
                                <td className="whitespace-nowrap px-3 py-2.5 font-bold text-slate-900">
                                  {tok.tokenDisplay}
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="font-medium text-slate-900">{tok.patient.fullName}</div>
                                  <div className="text-xs text-slate-500">{tok.patient.uhid}</div>
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5">
                                  <StatusBadge status={tok.isEmergency ? "EMERGENCY" : tok.priorityBand} />
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-600">
                                  {tok.eta ? `${tok.eta.minMinutes}–${tok.eta.maxMinutes} min` : "—"}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5">
                                  <div className="flex flex-wrap gap-1.5">
                                    {canEscalate && !tok.isEmergency && (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                          setEscalateTarget(tok);
                                          setEscalateReason("");
                                        }}
                                        className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-60"
                                      >
                                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                                        Escalate
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleTransition(tok.id, "HOLD")}
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                                    >
                                      Hold
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleTransition(tok.id, "CANCEL")}
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>

                    {/* Issued / Assisted Check-In & On-Hold Lists */}
                    {(snapshot.issuedTokens.length > 0 || snapshot.onHoldTokens.length > 0) && (
                      <div className="mt-6 grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 md:grid-cols-2">
                        <div>
                          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                            Pending Check-In ({snapshot.issuedTokens.length})
                          </h3>
                          <ul className="mt-2 space-y-2">
                            {snapshot.issuedTokens.map((tok) => (
                              <li key={tok.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs">
                                <div className="min-w-0">
                                  <span className="font-bold text-slate-900">{tok.tokenDisplay}</span>{" "}
                                  <span className="truncate text-slate-600">{tok.patient.fullName}</span>
                                </div>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleCheckIn(tok.id)}
                                  className="inline-flex shrink-0 items-center gap-1 rounded bg-teal-700 px-2.5 py-1 font-medium text-white hover:bg-teal-800 disabled:opacity-60"
                                >
                                  <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                  Check In
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                            On Hold ({snapshot.onHoldTokens.length})
                          </h3>
                          <ul className="mt-2 space-y-2">
                            {snapshot.onHoldTokens.map((tok) => (
                              <li key={tok.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs">
                                <div className="min-w-0">
                                  <span className="font-bold text-slate-900">{tok.tokenDisplay}</span>{" "}
                                  <span className="truncate text-slate-600">{tok.patient.fullName}</span>
                                </div>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleTransition(tok.id, "RESUME")}
                                  className="shrink-0 rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                                >
                                  Resume
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      ) : tab === "issue" && canIssue ? (
        <section className="max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
            <Ticket className="h-5 w-5 text-teal-700" aria-hidden="true" />
            Issue Walk-In / Assisted OPD Token
          </h2>
          <form onSubmit={(e) => void handleIssueToken(e)} className="mt-4 space-y-4">
            <div>
              <label htmlFor="issue-slot" className="block text-sm font-medium text-slate-700">
                Open Slot ({selectedDate})
              </label>
              <select
                id="issue-slot"
                required
                value={issueForm.slotId}
                onChange={(e) => setIssueForm((f) => ({ ...f, slotId: e.target.value }))}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {slots.length === 0 && <option value="">No open slots for {selectedDate}</option>}
                {slots.map((s) => {
                  const used = s.onsiteBooked + s.followupBooked + s.remoteBooked + s.sharedBooked;
                  return (
                    <option key={s.id} value={s.id}>
                      {s.doctor.name} · {s.department.code} ({used}/{s.effectiveCapacity} booked)
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label htmlFor="issue-patient" className="block text-sm font-medium text-slate-700">
                Patient
              </label>
              <select
                id="issue-patient"
                required
                value={issueForm.patientId}
                onChange={(e) => setIssueForm((f) => ({ ...f, patientId: e.target.value }))}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.uhid} · {p.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="issue-visit-type" className="block text-sm font-medium text-slate-700">
                  Visit Type
                </label>
                <select
                  id="issue-visit-type"
                  value={issueForm.visitType}
                  onChange={(e) =>
                    setIssueForm((f) => ({ ...f, visitType: e.target.value as "NEW" | "FOLLOW_UP" }))
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="NEW">New Walk-In</option>
                  <option value="FOLLOW_UP">Returning Follow-Up</option>
                </select>
              </div>
              <div>
                <label htmlFor="issue-reason" className="block text-sm font-medium text-slate-700">
                  Chief Complaint / Reason
                </label>
                <input
                  id="issue-reason"
                  type="text"
                  required
                  minLength={3}
                  value={issueForm.reason}
                  onChange={(e) => setIssueForm((f) => ({ ...f, reason: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={issueForm.autoCheckIn}
                onChange={(e) => setIssueForm((f) => ({ ...f, autoCheckIn: e.target.checked }))}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              Check in immediately into active waiting queue
            </label>
            <button
              type="submit"
              disabled={busy || !issueForm.slotId || !issueForm.patientId}
              className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              Issue Token
            </button>
          </form>

          {issuedResult && (
            <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
              <p className="font-bold">Token Issued: {issuedResult.tokenDisplay}</p>
              {issuedResult.accessCodeOnce && (
                <p className="mt-1 break-all text-xs">
                  One-time opaque status tracking endpoint:{" "}
                  <code>/api/public/queue/{issuedResult.accessCodeOnce}</code>
                </p>
              )}
            </div>
          )}
        </section>
      ) : tab === "kiosks" && isAdmin ? (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
              <MonitorSmartphone className="h-5 w-5 text-teal-700" aria-hidden="true" />
              Register Kiosk Device
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Public tablets use revocable device tokens (stored SHA-256 hashed) — zero staff cookies.
            </p>
            <form onSubmit={(e) => void handleCreateKiosk(e)} className="mt-4 space-y-3">
              <div>
                <label htmlFor="kiosk-code" className="block text-sm font-medium text-slate-700">
                  Device Code
                </label>
                <input
                  id="kiosk-code"
                  required
                  placeholder="KIOSK-LOBBY-1"
                  value={kioskForm.deviceCode}
                  onChange={(e) => setKioskForm((f) => ({ ...f, deviceCode: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="kiosk-label" className="block text-sm font-medium text-slate-700">
                  Location Label
                </label>
                <input
                  id="kiosk-label"
                  required
                  placeholder="Main Lobby Wall Tablet"
                  value={kioskForm.label}
                  onChange={(e) => setKioskForm((f) => ({ ...f, label: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="kiosk-dept" className="block text-sm font-medium text-slate-700">
                  Department Scope (Optional)
                </label>
                <select
                  id="kiosk-dept"
                  value={kioskForm.departmentId}
                  onChange={(e) => setKioskForm((f) => ({ ...f, departmentId: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="">All Departments</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} · {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Register Kiosk
              </button>
            </form>
            {kioskPlainToken && (
              <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="font-semibold">Save this device token now (shown once):</p>
                <code className="mt-1 block break-all font-mono">{kioskPlainToken}</code>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-900">Registered Devices</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Code</th>
                    <th className="px-3 py-2">Label</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {kiosks.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-5 text-center text-slate-500">
                        No kiosks registered yet.
                      </td>
                    </tr>
                  ) : (
                    kiosks.map((k) => (
                      <tr key={k.id}>
                        <td className="px-3 py-2 font-mono text-xs font-semibold text-slate-900">
                          {k.deviceCode}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{k.label}</td>
                        <td className="px-3 py-2">
                          <StatusBadge status={k.active ? "ACTIVE" : "INACTIVE"} />
                        </td>
                        <td className="px-3 py-2">
                          {k.active && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRevokeKiosk(k.id)}
                              className="rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-60"
                            >
                              Revoke
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : null}

      {/* Clinical Escalation Dialog (DOCTOR / ADMIN only) */}
      {escalateTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="escalate-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h2 id="escalate-title" className="flex items-center gap-2 text-lg font-bold text-red-800">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              Escalate Token {escalateTarget.tokenDisplay}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Moves patient to emergency priority (human-authorized clinical override; audited in QueueEvent &amp; AuditLog).
            </p>
            <div className="mt-4">
              <label htmlFor="escalate-reason" className="block text-sm font-medium text-slate-700">
                Clinical Reason (min 5 characters)
              </label>
              <textarea
                id="escalate-reason"
                rows={3}
                value={escalateReason}
                onChange={(e) => setEscalateReason(e.target.value)}
                placeholder="e.g., Acute dyspnea reported at triage"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEscalateTarget(null);
                  setEscalateReason("");
                }}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || escalateReason.trim().length < 5}
                onClick={() => void handleTransition(escalateTarget.id, "ESCALATE", escalateReason)}
                className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              >
                Confirm Escalation
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
