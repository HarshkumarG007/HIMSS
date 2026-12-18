"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarRange, RefreshCw, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { useDashboardUser } from "@/components/DashboardAuthProvider";
import { StatusBadge } from "@/components/StatusBadge";

type TabKey = "slots" | "templates" | "policies" | "rooms" | "exceptions";

interface Dept {
  id: string;
  code: string;
  name: string;
}
interface DoctorOpt {
  id: string;
  name: string;
  department: string;
}
interface RoomRow {
  id: string;
  code: string;
  name: string;
  capacityPerSlot: number;
  status: string;
  department: Dept;
}
interface ResourceRow {
  id: string;
  code: string;
  name: string;
  kind: string;
  maxConcurrent: number;
  status: string;
  department: Dept | null;
}
interface PolicyRow {
  id: string;
  departmentId: string | null;
  onsiteQuotaPct: number;
  followupQuotaPct: number;
  remoteQuotaPct: number;
  releaseMinutesBeforeEnd: number;
  maxConsecutiveOnsite: number;
  checkInGraceMinutes: number;
  maxActiveGuestBookingsPerPhone: number;
  allowOverbooking: boolean;
  department: Dept | null;
}
interface TemplateRow {
  id: string;
  weekday: number;
  startMinuteLocal: number;
  endMinuteLocal: number;
  slotDurationMinutes: number;
  totalPerSlot: number;
  onsiteQuota: number;
  followupQuota: number;
  remoteQuota: number;
  releaseMinutesBeforeEnd: number;
  active: boolean;
  version: number;
  department: Dept;
  doctor: { id: string; name: string; department: string };
  room: { id: string; code: string; name: string } | null;
  resource: { id: string; code: string; name: string } | null;
}
interface ExceptionRow {
  id: string;
  serviceDateLocal: string;
  kind: string;
  startMinuteLocal: number | null;
  endMinuteLocal: number | null;
  overrideTotalPerSlot: number | null;
  reason: string;
  doctor: { id: string; name: string } | null;
  room: { id: string; code: string; name: string } | null;
}
interface SlotRow {
  id: string;
  serviceDateLocal: string;
  startAt: string;
  endAt: string;
  effectiveCapacity: number;
  onsiteQuota: number;
  followupQuota: number;
  remoteQuota: number;
  onsiteBooked: number;
  followupBooked: number;
  remoteBooked: number;
  sharedBooked: number;
  status: "OPEN" | "PAUSED" | "CLOSED";
  scheduleVersion: number;
  department: Dept;
  doctor: { id: string; name: string; department: string };
  room: { id: string; code: string; name: string } | null;
}
interface SessionRow {
  id: string;
  doctorId: string;
  tokenPrefix: string;
  lastTokenSeq: number;
  delayMinutes: number;
  version: number;
  status: string;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function fmtMin(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function fmtLocalTime(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso.slice(11, 16);
  }
}

export function SchedulingConsole() {
  const user = useDashboardUser();
  const isAdmin = user.role === "ADMIN";

  const [tab, setTab] = useState<TabKey>("slots");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [departments, setDepartments] = useState<Dept[]>([]);
  const [doctors, setDoctors] = useState<DoctorOpt[]>([]);
  const [rooms, setRooms] = useState<RoomRow[]>([]);
  const [resources, setResources] = useState<ResourceRow[]>([]);
  const [policies, setPolicies] = useState<PolicyRow[]>([]);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [exceptions, setExceptions] = useState<ExceptionRow[]>([]);
  const [slots, setSlots] = useState<SlotRow[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: user.facilityTimezone || "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date())
  );
  const [timezone, setTimezone] = useState(user.facilityTimezone || "Asia/Kolkata");

  // Forms
  const [roomForm, setRoomForm] = useState({
    departmentId: "",
    code: "",
    name: "",
    capacityPerSlot: 15,
  });
  const [policyForm, setPolicyForm] = useState({
    departmentId: "",
    onsiteQuotaPct: 50,
    followupQuotaPct: 25,
    remoteQuotaPct: 25,
    releaseMinutesBeforeEnd: 15,
    maxConsecutiveOnsite: 2,
    checkInGraceMinutes: 15,
    maxActiveGuestBookingsPerPhone: 2,
  });
  const [tplForm, setTplForm] = useState({
    departmentId: "",
    doctorId: "",
    roomId: "",
    weekday: 1,
    startTime: "09:00",
    endTime: "13:00",
    slotDurationMinutes: 30,
    totalPerSlot: 15,
    onsiteQuota: 8,
    followupQuota: 4,
    remoteQuota: 3,
    releaseMinutesBeforeEnd: 15,
  });
  const [excForm, setExcForm] = useState({
    doctorId: "",
    serviceDateLocal: selectedDate,
    kind: "LEAVE" as "HOLIDAY" | "LEAVE" | "BLOCK" | "OVERRIDE",
    reason: "",
  });

  const fetchSchedulingData = useCallback(async (date: string) => {
    const [deptRes, docRes, roomRes, resRes, polRes, tplRes, excRes, slotRes] =
      await Promise.all([
        apiFetch<{ departments: Dept[] }>("/api/scheduling/departments"),
        apiFetch<{ doctors: DoctorOpt[] }>("/api/doctors?limit=100"),
        apiFetch<{ rooms: RoomRow[] }>("/api/scheduling/rooms"),
        apiFetch<{ resources: ResourceRow[] }>("/api/scheduling/resources"),
        apiFetch<{ policies: PolicyRow[] }>("/api/scheduling/policies"),
        apiFetch<{ templates: TemplateRow[] }>("/api/scheduling/templates"),
        apiFetch<{ exceptions: ExceptionRow[] }>("/api/scheduling/exceptions"),
        apiFetch<{
          serviceDateLocal: string;
          timezone: string;
          slots: SlotRow[];
          sessions: SessionRow[];
        }>(`/api/scheduling/slots?date=${encodeURIComponent(date)}`),
      ]);
    return { deptRes, docRes, roomRes, resRes, polRes, tplRes, excRes, slotRes };
  }, []);

  const applySchedulingData = useCallback(
    (data: Awaited<ReturnType<typeof fetchSchedulingData>>) => {
      setDepartments(data.deptRes.departments);
      setDoctors(data.docRes.doctors);
      setRooms(data.roomRes.rooms);
      setResources(data.resRes.resources);
      setPolicies(data.polRes.policies);
      setTemplates(data.tplRes.templates);
      setExceptions(data.excRes.exceptions);
      setSlots(data.slotRes.slots);
      setSessions(data.slotRes.sessions);
      setTimezone(data.slotRes.timezone);

      if (data.deptRes.departments[0]) {
        const firstDept = data.deptRes.departments[0].id;
        setRoomForm((f) => (f.departmentId ? f : { ...f, departmentId: firstDept }));
        setTplForm((f) => (f.departmentId ? f : { ...f, departmentId: firstDept }));
      }
      if (data.docRes.doctors[0]) {
        const firstDoc = data.docRes.doctors[0].id;
        setTplForm((f) => (f.doctorId ? f : { ...f, doctorId: firstDoc }));
      }
    },
    []
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchSchedulingData(selectedDate);
      applySchedulingData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load scheduling data");
    } finally {
      setLoading(false);
    }
  }, [selectedDate, fetchSchedulingData, applySchedulingData]);

  useEffect(() => {
    let cancelled = false;
    fetchSchedulingData(selectedDate)
      .then((data) => {
        if (!cancelled) {
          applySchedulingData(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load scheduling data");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDate, fetchSchedulingData, applySchedulingData]);

  async function handleGenerate14Days() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        createdSlots: number;
        skippedSlots: number;
        createdSessions: number;
        startDateLocal: string;
        days: number;
      }>("/api/scheduling/generate", {
        method: "POST",
        body: JSON.stringify({ startDateLocal: selectedDate, days: 14 }),
      });
      setNotice(
        `Generated ${res.createdSlots} new slot(s) and ${res.createdSessions} queue session(s) for ${res.days} days from ${res.startDateLocal} (${res.skippedSlots} existing slot(s) skipped safely).`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Slot generation failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleSlotStatus(slotId: string, status: "OPEN" | "PAUSED" | "CLOSED") {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/scheduling/slots/${slotId}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setNotice(`Slot status updated to ${status}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed updating slot status");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch("/api/scheduling/rooms", {
        method: "POST",
        body: JSON.stringify(roomForm),
      });
      setRoomForm((f) => ({ ...f, code: "", name: "" }));
      setNotice("Room created successfully.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed creating room");
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePolicy(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch("/api/scheduling/policies", {
        method: "POST",
        body: JSON.stringify({
          ...policyForm,
          departmentId: policyForm.departmentId || null,
          allowOverbooking: false,
        }),
      });
      setNotice("Priority policy saved.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed saving priority policy");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const [sh, sm] = tplForm.startTime.split(":").map(Number);
    const [eh, em] = tplForm.endTime.split(":").map(Number);
    try {
      await apiFetch("/api/scheduling/templates", {
        method: "POST",
        body: JSON.stringify({
          departmentId: tplForm.departmentId,
          doctorId: tplForm.doctorId,
          roomId: tplForm.roomId || null,
          weekday: Number(tplForm.weekday),
          startMinuteLocal: sh * 60 + sm,
          endMinuteLocal: eh * 60 + em,
          slotDurationMinutes: Number(tplForm.slotDurationMinutes),
          totalPerSlot: Number(tplForm.totalPerSlot),
          onsiteQuota: Number(tplForm.onsiteQuota),
          followupQuota: Number(tplForm.followupQuota),
          remoteQuota: Number(tplForm.remoteQuota),
          releaseMinutesBeforeEnd: Number(tplForm.releaseMinutesBeforeEnd),
        }),
      });
      setNotice("Recurring schedule template added.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed creating template");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateException(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch("/api/scheduling/exceptions", {
        method: "POST",
        body: JSON.stringify({
          doctorId: excForm.doctorId || null,
          serviceDateLocal: excForm.serviceDateLocal,
          kind: excForm.kind,
          reason: excForm.reason,
        }),
      });
      setExcForm((f) => ({ ...f, reason: "" }));
      setNotice("Schedule exception recorded and affected slots updated.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed creating exception");
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: "slots", label: "Daily Slots & Capacity" },
    { key: "templates", label: "Recurring Templates" },
    { key: "policies", label: "Priority Policies" },
    { key: "rooms", label: "Rooms & Resources" },
    { key: "exceptions", label: "Holidays & Leave" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
            <CalendarRange className="h-6 w-6 text-teal-700" aria-hidden="true" />
            <span>OPD Schedule &amp; Capacity Center</span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Facility timezone: <span className="font-medium text-slate-800">{timezone}</span> ·
            Configurable daily quotas, channel allocations, and anti-starvation fairness (ADR-030).
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGenerate14Days()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Generate Next 14 Days
          </button>
        )}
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

      <div role="tablist" aria-label="Scheduling sections" className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {tabs.map((t) => (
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
        <p className="text-sm text-slate-500">Loading facility schedules…</p>
      ) : tab === "slots" ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4">
            <div>
              <label htmlFor="slot-date" className="block text-xs font-medium text-slate-700">
                Service Date ({timezone})
              </label>
              <input
                id="slot-date"
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="mt-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
              />
            </div>
            <p className="text-xs text-slate-600">
              {slots.length} slot(s) · {sessions.length} queue session(s)
            </p>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Window</th>
                  <th className="px-4 py-3">Doctor &amp; Dept</th>
                  <th className="px-4 py-3">Room</th>
                  <th className="px-4 py-3">Capacity (Booked / Max)</th>
                  <th className="px-4 py-3">Quotas (On-site / F/U / Remote)</th>
                  <th className="px-4 py-3">Status</th>
                  {isAdmin && <th className="px-4 py-3">Controls</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {slots.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 7 : 6} className="px-4 py-8 text-center text-slate-500">
                      No slots generated for {selectedDate}. Create a recurring template and click &ldquo;Generate Next 14 Days&rdquo;.
                    </td>
                  </tr>
                ) : (
                  slots.map((s) => {
                    const booked = s.onsiteBooked + s.followupBooked + s.remoteBooked + s.sharedBooked;
                    return (
                      <tr key={s.id}>
                        <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-900">
                          {fmtLocalTime(s.startAt, timezone)}–{fmtLocalTime(s.endAt, timezone)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{s.doctor.name}</div>
                          <div className="text-xs text-slate-500">{s.department.name}</div>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{s.room?.code ?? "—"}</td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {booked} / {s.effectiveCapacity}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {s.onsiteBooked}/{s.onsiteQuota} · {s.followupBooked}/{s.followupQuota} · {s.remoteBooked}/{s.remoteQuota}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={s.status} />
                        </td>
                        {isAdmin && (
                          <td className="whitespace-nowrap px-4 py-3">
                            <div className="flex gap-1.5">
                              {s.status !== "OPEN" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleSlotStatus(s.id, "OPEN")}
                                  className="rounded border border-emerald-300 px-2 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
                                >
                                  Open
                                </button>
                              )}
                              {s.status !== "PAUSED" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleSlotStatus(s.id, "PAUSED")}
                                  className="rounded border border-amber-300 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-50"
                                >
                                  Pause
                                </button>
                              )}
                              {s.status !== "CLOSED" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleSlotStatus(s.id, "CLOSED")}
                                  className="rounded border border-red-300 px-2 py-1 text-xs font-medium text-red-800 hover:bg-red-50"
                                >
                                  Close
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : tab === "templates" ? (
        <section className="space-y-6">
          {isAdmin && (
            <form onSubmit={(e) => void handleCreateTemplate(e)} className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-4">
              <div>
                <label htmlFor="tpl-dept" className="block text-xs font-medium text-slate-700">Department</label>
                <select id="tpl-dept" value={tplForm.departmentId} onChange={(e) => setTplForm({ ...tplForm, departmentId: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="tpl-doc" className="block text-xs font-medium text-slate-700">Doctor</label>
                <select id="tpl-doc" value={tplForm.doctorId} onChange={(e) => setTplForm({ ...tplForm, doctorId: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
                  {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="tpl-room" className="block text-xs font-medium text-slate-700">Room (optional)</label>
                <select id="tpl-room" value={tplForm.roomId} onChange={(e) => setTplForm({ ...tplForm, roomId: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
                  <option value="">Any / unassigned</option>
                  {rooms.map((r) => <option key={r.id} value={r.id}>{r.code} ({r.capacityPerSlot}/slot)</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="tpl-day" className="block text-xs font-medium text-slate-700">Weekday</label>
                <select id="tpl-day" value={tplForm.weekday} onChange={(e) => setTplForm({ ...tplForm, weekday: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
                  {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="tpl-start" className="block text-xs font-medium text-slate-700">Start</label>
                <input id="tpl-start" type="time" value={tplForm.startTime} onChange={(e) => setTplForm({ ...tplForm, startTime: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="tpl-end" className="block text-xs font-medium text-slate-700">End</label>
                <input id="tpl-end" type="time" value={tplForm.endTime} onChange={(e) => setTplForm({ ...tplForm, endTime: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="tpl-dur" className="block text-xs font-medium text-slate-700">Slot Mins</label>
                <input id="tpl-dur" type="number" min={5} max={240} value={tplForm.slotDurationMinutes} onChange={(e) => setTplForm({ ...tplForm, slotDurationMinutes: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="tpl-total" className="block text-xs font-medium text-slate-700">Total / Slot</label>
                <input id="tpl-total" type="number" min={1} max={200} value={tplForm.totalPerSlot} onChange={(e) => setTplForm({ ...tplForm, totalPerSlot: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="tpl-on" className="block text-xs font-medium text-slate-700">On-site Quota</label>
                <input id="tpl-on" type="number" min={0} max={200} value={tplForm.onsiteQuota} onChange={(e) => setTplForm({ ...tplForm, onsiteQuota: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="tpl-fu" className="block text-xs font-medium text-slate-700">Follow-up Quota</label>
                <input id="tpl-fu" type="number" min={0} max={200} value={tplForm.followupQuota} onChange={(e) => setTplForm({ ...tplForm, followupQuota: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="tpl-rm" className="block text-xs font-medium text-slate-700">Remote Quota</label>
                <input id="tpl-rm" type="number" min={0} max={200} value={tplForm.remoteQuota} onChange={(e) => setTplForm({ ...tplForm, remoteQuota: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div className="flex items-end">
                <button type="submit" disabled={busy} className="w-full rounded-md bg-teal-700 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
                  Add Template
                </button>
              </div>
            </form>
          )}
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Doctor</th>
                  <th className="px-4 py-3">Day &amp; Hours</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Quotas (O/F/R/Tot)</th>
                  <th className="px-4 py-3">Room</th>
                  <th className="px-4 py-3">Ver</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {templates.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3 font-medium text-slate-900">{t.doctor.name}</td>
                    <td className="px-4 py-3">{WEEKDAYS[t.weekday]} {fmtMin(t.startMinuteLocal)}–{fmtMin(t.endMinuteLocal)}</td>
                    <td className="px-4 py-3">{t.slotDurationMinutes} min</td>
                    <td className="px-4 py-3">{t.onsiteQuota} / {t.followupQuota} / {t.remoteQuota} (max {t.totalPerSlot})</td>
                    <td className="px-4 py-3">{t.room?.code ?? "—"}</td>
                    <td className="px-4 py-3">v{t.version}</td>
                  </tr>
                ))}
                {templates.length === 0 && (
                  <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No recurring templates yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : tab === "policies" ? (
        <section className="space-y-6">
          <div className="flex items-start gap-2 rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
            <span>
              <strong>ADR-030 Anti-Starvation Default:</strong> After <strong>maxConsecutiveOnsite</strong> (default <strong>2</strong>) consecutive walk-in calls, the queue serves the longest-waiting eligible checked-in follow-up or remote patient. Clinical urgency overrides always remain authorized-staff-only.
            </span>
          </div>
          {isAdmin && (
            <form onSubmit={(e) => void handleSavePolicy(e)} className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-4">
              <div>
                <label htmlFor="pol-dept" className="block text-xs font-medium text-slate-700">Scope</label>
                <select id="pol-dept" value={policyForm.departmentId} onChange={(e) => setPolicyForm({ ...policyForm, departmentId: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
                  <option value="">Facility Default</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="pol-consec" className="block text-xs font-medium text-slate-700">Max Consecutive On-site</label>
                <input id="pol-consec" type="number" min={1} max={20} value={policyForm.maxConsecutiveOnsite} onChange={(e) => setPolicyForm({ ...policyForm, maxConsecutiveOnsite: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="pol-on" className="block text-xs font-medium text-slate-700">On-site %</label>
                <input id="pol-on" type="number" min={0} max={100} value={policyForm.onsiteQuotaPct} onChange={(e) => setPolicyForm({ ...policyForm, onsiteQuotaPct: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="pol-fu" className="block text-xs font-medium text-slate-700">Follow-up %</label>
                <input id="pol-fu" type="number" min={0} max={100} value={policyForm.followupQuotaPct} onChange={(e) => setPolicyForm({ ...policyForm, followupQuotaPct: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="pol-rm" className="block text-xs font-medium text-slate-700">Remote %</label>
                <input id="pol-rm" type="number" min={0} max={100} value={policyForm.remoteQuotaPct} onChange={(e) => setPolicyForm({ ...policyForm, remoteQuotaPct: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="pol-rel" className="block text-xs font-medium text-slate-700">Release Cutoff (mins)</label>
                <input id="pol-rel" type="number" min={0} max={240} value={policyForm.releaseMinutesBeforeEnd} onChange={(e) => setPolicyForm({ ...policyForm, releaseMinutesBeforeEnd: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="pol-cap" className="block text-xs font-medium text-slate-700">Guest Cap / Phone</label>
                <input id="pol-cap" type="number" min={1} max={20} value={policyForm.maxActiveGuestBookingsPerPhone} onChange={(e) => setPolicyForm({ ...policyForm, maxActiveGuestBookingsPerPhone: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div className="flex items-end">
                <button type="submit" disabled={busy} className="w-full rounded-md bg-teal-700 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
                  Save Policy
                </button>
              </div>
            </form>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {policies.map((p) => (
              <div key={p.id} className="rounded-lg border border-slate-200 bg-white p-4 text-sm">
                <p className="font-semibold text-slate-900">{p.department ? p.department.name : "Facility Default"}</p>
                <p className="mt-1 text-slate-700">
                  Quotas: <strong>{p.onsiteQuotaPct}%</strong> on-site · <strong>{p.followupQuotaPct}%</strong> follow-up · <strong>{p.remoteQuotaPct}%</strong> remote
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Max consecutive on-site: <strong>{p.maxConsecutiveOnsite}</strong> · Release: {p.releaseMinutesBeforeEnd}m · Check-in grace: {p.checkInGraceMinutes}m · Guest cap/phone: {p.maxActiveGuestBookingsPerPhone}
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : tab === "rooms" ? (
        <section className="space-y-6">
          {isAdmin && (
            <form onSubmit={(e) => void handleCreateRoom(e)} className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-5">
              <div>
                <label htmlFor="rm-dept" className="block text-xs font-medium text-slate-700">Department</label>
                <select id="rm-dept" value={roomForm.departmentId} onChange={(e) => setRoomForm({ ...roomForm, departmentId: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="rm-code" className="block text-xs font-medium text-slate-700">Code</label>
                <input id="rm-code" required value={roomForm.code} onChange={(e) => setRoomForm({ ...roomForm, code: e.target.value })} placeholder="OPD-101" className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="rm-name" className="block text-xs font-medium text-slate-700">Room Name</label>
                <input id="rm-name" required value={roomForm.name} onChange={(e) => setRoomForm({ ...roomForm, name: e.target.value })} placeholder="Consultation Room 1" className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="rm-cap" className="block text-xs font-medium text-slate-700">Cap / Slot</label>
                <input id="rm-cap" type="number" min={1} max={200} value={roomForm.capacityPerSlot} onChange={(e) => setRoomForm({ ...roomForm, capacityPerSlot: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div className="flex items-end">
                <button type="submit" disabled={busy} className="w-full rounded-md bg-teal-700 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
                  Add Room
                </button>
              </div>
            </form>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <h2 className="text-sm font-semibold text-slate-900">Rooms ({rooms.length})</h2>
              <ul className="mt-3 divide-y divide-slate-100 text-sm">
                {rooms.map((r) => (
                  <li key={r.id} className="flex items-center justify-between py-2">
                    <span><strong>{r.code}</strong> — {r.name} ({r.department.name})</span>
                    <span className="text-xs text-slate-600">{r.capacityPerSlot}/slot · {r.status}</span>
                  </li>
                ))}
                {rooms.length === 0 && <li className="py-4 text-center text-slate-500">No rooms configured.</li>}
              </ul>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <h2 className="text-sm font-semibold text-slate-900">Equipment / Resources ({resources.length})</h2>
              <ul className="mt-3 divide-y divide-slate-100 text-sm">
                {resources.map((r) => (
                  <li key={r.id} className="flex items-center justify-between py-2">
                    <span><strong>{r.code}</strong> — {r.name} ({r.kind})</span>
                    <span className="text-xs text-slate-600">{r.maxConcurrent} concurrent</span>
                  </li>
                ))}
                {resources.length === 0 && <li className="py-4 text-center text-slate-500">No shared equipment resources configured.</li>}
              </ul>
            </div>
          </div>
        </section>
      ) : (
        <section className="space-y-6">
          {isAdmin && (
            <form onSubmit={(e) => void handleCreateException(e)} className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-4">
              <div>
                <label htmlFor="exc-date" className="block text-xs font-medium text-slate-700">Service Date</label>
                <input id="exc-date" type="date" required value={excForm.serviceDateLocal} onChange={(e) => setExcForm({ ...excForm, serviceDateLocal: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="exc-kind" className="block text-xs font-medium text-slate-700">Type</label>
                <select id="exc-kind" value={excForm.kind} onChange={(e) => setExcForm({ ...excForm, kind: e.target.value as typeof excForm.kind })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
                  <option value="HOLIDAY">HOLIDAY</option>
                  <option value="LEAVE">LEAVE</option>
                  <option value="BLOCK">BLOCK</option>
                  <option value="OVERRIDE">OVERRIDE</option>
                </select>
              </div>
              <div>
                <label htmlFor="exc-doc" className="block text-xs font-medium text-slate-700">Doctor (optional)</label>
                <select id="exc-doc" value={excForm.doctorId} onChange={(e) => setExcForm({ ...excForm, doctorId: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
                  <option value="">All facility doctors</option>
                  {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="exc-reason" className="block text-xs font-medium text-slate-700">Reason (&ge;5 chars)</label>
                <input id="exc-reason" required minLength={5} value={excForm.reason} onChange={(e) => setExcForm({ ...excForm, reason: e.target.value })} placeholder="Annual hospital holiday" className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
              </div>
              <div className="sm:col-span-4">
                <button type="submit" disabled={busy} className="rounded-md bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
                  Record Exception &amp; Update Affected Slots
                </button>
              </div>
            </form>
          )}
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Kind</th>
                  <th className="px-4 py-3">Scope</th>
                  <th className="px-4 py-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {exceptions.map((ex) => (
                  <tr key={ex.id}>
                    <td className="px-4 py-3 font-medium text-slate-900">{ex.serviceDateLocal}</td>
                    <td className="px-4 py-3">{ex.kind}</td>
                    <td className="px-4 py-3">{ex.doctor?.name ?? ex.room?.code ?? "Entire facility"}</td>
                    <td className="px-4 py-3 text-slate-700">{ex.reason}</td>
                  </tr>
                ))}
                {exceptions.length === 0 && (
                  <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">No exceptions recorded.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
