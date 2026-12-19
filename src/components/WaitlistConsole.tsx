"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock, ListPlus, RefreshCw } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { StatusBadge } from "./StatusBadge";

interface WaitlistRow {
  id: string;
  visitType: string;
  preferredDateLocal: string;
  status: string;
  offerExpiresAt: string | null;
  department: { id: string; code: string; name: string };
  doctor: { id: string; name: string } | null;
  patient: { id: string; uhid: string; fullName: string };
}

interface DeptOpt {
  id: string;
  code: string;
  name: string;
}

interface PatientOpt {
  id: string;
  uhid: string;
  fullName: string;
}

interface SlotOpt {
  id: string;
  serviceDateLocal: string;
  effectiveCapacity: number;
  onsiteBooked: number;
  followupBooked: number;
  remoteBooked: number;
  sharedBooked: number;
  doctor: { name: string };
  department: { code: string };
  status: string;
}

interface WaitlistHealth {
  overdueUnprocessedOffers: number;
  retryScheduledOffers: number;
  deadLetteredOffers: number;
  oldestOverdueAt: string | null;
  notificationCounts: {
    PENDING: number;
    SENT: number;
    FAILED: number;
    DEAD_LETTER: number;
    DEMO_NOOP: number;
  };
}

function todayLocal(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function WaitlistConsole() {
  const [entries, setEntries] = useState<WaitlistRow[]>([]);
  const [departments, setDepartments] = useState<DeptOpt[]>([]);
  const [patients, setPatients] = useState<PatientOpt[]>([]);
  const [slots, setSlots] = useState<SlotOpt[]>([]);
  const [health, setHealth] = useState<WaitlistHealth | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState("");
  const [form, setForm] = useState({
    departmentId: "",
    patientId: "",
    visitType: "FOLLOW_UP" as "NEW" | "FOLLOW_UP",
    preferredDateLocal: todayLocal(),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const [wlRes, depRes, patRes, slotRes, healthRes] = await Promise.all([
      apiFetch<{ entries: WaitlistRow[] }>("/api/waitlist"),
      apiFetch<{ departments: DeptOpt[] }>("/api/scheduling/departments"),
      apiFetch<{ patients: PatientOpt[] }>("/api/patients?limit=50"),
      apiFetch<{ slots: SlotOpt[] }>(`/api/scheduling/slots?date=${encodeURIComponent(form.preferredDateLocal)}`),
      apiFetch<WaitlistHealth>("/api/waitlist/health"),
    ]);
    setEntries(wlRes.entries);
    setDepartments(depRes.departments);
    setPatients(patRes.patients);
    setHealth(healthRes);
    const open = slotRes.slots.filter((s) => s.status === "OPEN");
    setSlots(open);
    setSelectedSlotId((prev) => (prev && open.some((s) => s.id === prev) ? prev : open[0]?.id ?? ""));
    setForm((f) => ({
      ...f,
      departmentId: f.departmentId || depRes.departments[0]?.id || "",
      patientId: f.patientId || patRes.patients[0]?.id || "",
    }));
  }, [form.preferredDateLocal]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiFetch<{ entries: WaitlistRow[] }>("/api/waitlist"),
      apiFetch<{ departments: DeptOpt[] }>("/api/scheduling/departments"),
      apiFetch<{ patients: PatientOpt[] }>("/api/patients?limit=50"),
      apiFetch<{ slots: SlotOpt[] }>(`/api/scheduling/slots?date=${encodeURIComponent(todayLocal())}`),
      apiFetch<WaitlistHealth>("/api/waitlist/health"),
    ])
      .then(([wlRes, depRes, patRes, slotRes, healthRes]) => {
        if (cancelled) return;
        setEntries(wlRes.entries);
        setDepartments(depRes.departments);
        setPatients(patRes.patients);
        setHealth(healthRes);
        const open = slotRes.slots.filter((s) => s.status === "OPEN");
        setSlots(open);
        setSelectedSlotId(open[0]?.id ?? "");
        setForm((f) => ({
          ...f,
          departmentId: depRes.departments[0]?.id ?? "",
          patientId: patRes.patients[0]?.id ?? "",
        }));
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed loading waitlist");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleEnroll(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch("/api/waitlist", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setNotice("Patient added to waitlist (FOLLOW-UP prioritized before NEW).");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed adding to waitlist");
    } finally {
      setBusy(false);
    }
  }

  async function handleOfferVacancy() {
    if (!selectedSlotId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ offered: { entry: WaitlistRow } | null }>("/api/waitlist/offer", {
        method: "POST",
        body: JSON.stringify({ slotId: selectedSlotId, ttlMinutes: 30 }),
      });
      setNotice(
        res.offered
          ? `Offered vacancy to ${res.offered.entry.patient?.uhid ?? "waitlisted patient"} (30 min expiry).`
          : "No eligible ACTIVE waitlist entries match this slot."
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed offering vacancy");
    } finally {
      setBusy(false);
    }
  }

  async function handleAccept(entryId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ token: { tokenDisplay: string } | null }>(
        `/api/waitlist/${encodeURIComponent(entryId)}/accept`,
        { method: "POST", body: JSON.stringify({}) }
      );
      setNotice(res.token ? `Offer accepted — issued token ${res.token.tokenDisplay}.` : "Offer already accepted.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed accepting offer");
    } finally {
      setBusy(false);
    }
  }

  async function handleExpireSweep() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ expiredCount: number }>("/api/waitlist/expire", { method: "POST" });
      setNotice(`Swept ${res.expiredCount} expired waitlist offer(s).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed expiring offers");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
            <ListPlus className="h-6 w-6 text-teal-700" aria-hidden="true" />
            Intelligent OPD Waitlist
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Atomic vacancy offers prioritizing follow-up patients with expiry timers and zero oversell.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleExpireSweep()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          <Clock className="h-4 w-4" aria-hidden="true" />
          Expire Stale Offers
        </button>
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

      {health && (
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-4">
          <div>
            <p className="font-medium text-slate-600">Overdue Unprocessed</p>
            <p className={`mt-0.5 text-lg font-bold tabular-nums ${health.overdueUnprocessedOffers > 0 ? "text-amber-700" : "text-slate-900"}`}>
              {health.overdueUnprocessedOffers}
            </p>
          </div>
          <div>
            <p className="font-medium text-slate-600">Retry Scheduled</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">{health.retryScheduledOffers}</p>
          </div>
          <div>
            <p className="font-medium text-slate-600">Expiry Dead-Letter</p>
            <p className={`mt-0.5 text-lg font-bold tabular-nums ${health.deadLetteredOffers > 0 ? "text-red-700" : "text-slate-900"}`}>
              {health.deadLetteredOffers}
            </p>
          </div>
          <div>
            <p className="font-medium text-slate-600">Delivery (Sent / Fail / Demo)</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
              {health.notificationCounts.SENT} / {health.notificationCounts.FAILED + health.notificationCounts.DEAD_LETTER} / {health.notificationCounts.DEMO_NOOP}
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <form onSubmit={(e) => void handleEnroll(e)} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Add Patient to Waitlist</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="wl-dept" className="block text-xs font-medium text-slate-700">Department</label>
              <select id="wl-dept" value={form.departmentId} onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value }))} className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm">
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="wl-patient" className="block text-xs font-medium text-slate-700">Patient</label>
              <select id="wl-patient" value={form.patientId} onChange={(e) => setForm((f) => ({ ...f, patientId: e.target.value }))} className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm">
                {patients.map((p) => <option key={p.id} value={p.id}>{p.uhid} · {p.fullName}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="wl-visit" className="block text-xs font-medium text-slate-700">Visit Type</label>
              <select id="wl-visit" value={form.visitType} onChange={(e) => setForm((f) => ({ ...f, visitType: e.target.value as "NEW" | "FOLLOW_UP" }))} className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="FOLLOW_UP">Follow-Up (Priority)</option>
                <option value="NEW">New Consultation</option>
              </select>
            </div>
            <div>
              <label htmlFor="wl-date" className="block text-xs font-medium text-slate-700">Preferred Date</label>
              <input id="wl-date" type="date" value={form.preferredDateLocal} onChange={(e) => setForm((f) => ({ ...f, preferredDateLocal: e.target.value }))} className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" />
            </div>
          </div>
          <button type="submit" disabled={busy || !form.departmentId || !form.patientId} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">
            Enroll on Waitlist
          </button>
        </form>

        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Offer Open Slot Vacancy</h2>
          <div>
            <label htmlFor="wl-slot" className="block text-xs font-medium text-slate-700">Open Slot ({form.preferredDateLocal})</label>
            <select id="wl-slot" value={selectedSlotId} onChange={(e) => setSelectedSlotId(e.target.value)} className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm">
              {slots.length === 0 && <option value="">No open slots</option>}
              {slots.map((s) => {
                const used = s.onsiteBooked + s.followupBooked + s.remoteBooked + s.sharedBooked;
                return (
                  <option key={s.id} value={s.id}>
                    {s.doctor.name} · {s.department.code} ({used}/{s.effectiveCapacity})
                  </option>
                );
              })}
            </select>
          </div>
          <div className="flex gap-2">
            <button type="button" disabled={busy || !selectedSlotId} onClick={() => void handleOfferVacancy()} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">
              Send Next Offer (30m TTL)
            </button>
            <button type="button" disabled={busy} onClick={() => void loadAll()} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700">
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-2.5">Patient</th>
              <th className="px-4 py-2.5">Department</th>
              <th className="px-4 py-2.5">Visit Type</th>
              <th className="px-4 py-2.5">Date</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {entries.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  No waitlist entries yet.
                </td>
              </tr>
            ) : (
              entries.map((entry) => (
                <tr key={entry.id}>
                  <td className="px-4 py-2.5 font-medium text-slate-900">
                    {entry.patient.uhid} · {entry.patient.fullName}
                  </td>
                  <td className="px-4 py-2.5 text-slate-700">{entry.department.name}</td>
                  <td className="px-4 py-2.5"><StatusBadge status={entry.visitType} /></td>
                  <td className="px-4 py-2.5 text-slate-700">{entry.preferredDateLocal}</td>
                  <td className="px-4 py-2.5"><StatusBadge status={entry.status} /></td>
                  <td className="px-4 py-2.5">
                    {entry.status === "OFFERED" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAccept(entry.id)}
                        className="rounded bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        Accept Offer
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
  );
}
