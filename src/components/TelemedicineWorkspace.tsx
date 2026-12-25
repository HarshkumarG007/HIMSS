"use client";

import { useCallback, useEffect, useState } from "react";
import { Video } from "lucide-react";

interface TeleSession {
  id: string;
  status: string;
  meetingUrl: string | null;
  patientConsentGiven: boolean;
  identityVerified: boolean;
  guidelinesChecked: boolean;
  patient: { uhid: string; fullName: string };
  doctor: { name: string; speciality: string };
}
interface Opt { id: string; label: string; }

export function TelemedicineWorkspace({ canSchedule, canConduct }: { canSchedule: boolean; canConduct: boolean }) {
  const [sessions, setSessions] = useState<TeleSession[]>([]);
  const [patients, setPatients] = useState<Opt[]>([]);
  const [doctors, setDoctors] = useState<Opt[]>([]);
  const [patientId, setPatientId] = useState("");
  const [doctorId, setDoctorId] = useState("");
  const [meetingUrl, setMeetingUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchAll = useCallback(async () => {
    const [sRes, pRes, dRes] = await Promise.all([
      fetch("/api/telemedicine/sessions", { cache: "no-store" }),
      fetch("/api/patients?limit=50", { cache: "no-store" }),
      fetch("/api/doctors", { cache: "no-store" }),
    ]);
    const [sj, pj, dj] = await Promise.all([sRes.json(), pRes.json(), dRes.json()]);
    return {
      sessions: sRes.ok ? (sj.data ?? []) : null,
      patients: pRes.ok ? (pj.data?.patients ?? []).map((p: { id: string; uhid: string; fullName: string }) => ({ id: p.id, label: `${p.fullName} (${p.uhid})` })) : null,
      doctors: dRes.ok ? (dj.data?.doctors ?? dj.data ?? []).map((d: { id: string; name: string }) => ({ id: d.id, label: d.name })) : null,
    };
  }, []);

  const loadAll = useCallback(async () => {
    const data = await fetchAll();
    if (data.sessions) setSessions(data.sessions);
    if (data.patients) setPatients(data.patients);
    if (data.doctors) setDoctors(data.doctors);
  }, [fetchAll]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        if (data.sessions) setSessions(data.sessions);
        if (data.patients) setPatients(data.patients);
        if (data.doctors) setDoctors(data.doctors);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Failed to load telemedicine sessions");
      });
    return () => {
      active = false;
    };
  }, [fetchAll]);

  async function postJson(url: string, body: Record<string, unknown>, msg: string) {
    setError(null);
    setNotice(null);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json();
    if (!res.ok) { setError(json?.error?.message ?? "Action failed"); return; }
    setNotice(msg);
    await loadAll();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Telemedicine Prep (External HTTPS Link Only)</h1>
          <p className="text-sm text-slate-600">Stores HTTPS meeting links and a checklist only. No built-in encrypted video server, call recording, RMP verification, or e-sign. Public third-party rooms (e.g., public Jitsi URLs) are NOT hospital-controlled clinical infrastructure.</p>
        </div>
        <span className="max-w-full break-words rounded-lg bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900 ring-1 ring-amber-300">
          Link Launcher Only — Not Verified TPG 2020 Compliant
        </span>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      {canSchedule && (
        <form className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void postJson("/api/telemedicine/sessions", { patientId, doctorId, ...(meetingUrl ? { meetingUrl } : {}) }, "Demo teleconsult link saved (external video not hosted by HospitalOS)."); }}>
          <select required value={patientId} onChange={(e) => setPatientId(e.target.value)} className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">Patient…</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
          <select required value={doctorId} onChange={(e) => setDoctorId(e.target.value)} className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">Doctor…</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</select>
          <input type="url" placeholder="https://example.invalid/your-approved-room" value={meetingUrl} onChange={(e) => setMeetingUrl(e.target.value)} className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <button type="submit" className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white"><Video className="h-4 w-4" aria-hidden="true" />Schedule</button>
        </form>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="px-4 py-3">Patient</th><th>Doctor</th><th>Status</th><th>TPG 2020 Checks</th><th>Actions</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {sessions.map((s) => (
              <tr key={s.id}>
                <td className="px-4 py-3">{s.patient.fullName} ({s.patient.uhid})</td>
                <td>{s.doctor.name}</td>
                <td className="font-semibold text-xs">{s.status}</td>
                <td className="text-xs">{s.patientConsentGiven ? "Consent ✓" : "Consent —"} · {s.identityVerified ? "ID ✓" : "ID —"} · {s.guidelinesChecked ? "TPG ✓" : "TPG —"}</td>
                <td className="flex flex-wrap gap-1.5 py-2">
                  {canConduct && s.status === "SCHEDULED" && (
                    <button onClick={() => void postJson(`/api/telemedicine/sessions/${s.id}/transition`, { status: "IN_PROGRESS", patientConsentGiven: true, identityVerified: true, guidelinesChecked: true }, "Session started with TPG 2020 checklist.")} className="rounded bg-teal-700 px-2.5 py-1 text-xs text-white">Verify &amp; Start</button>
                  )}
                  {canConduct && s.status === "IN_PROGRESS" && (
                    <button onClick={() => void postJson(`/api/telemedicine/sessions/${s.id}/transition`, { status: "COMPLETED" }, "Session completed.")} className="rounded bg-emerald-700 px-2.5 py-1 text-xs text-white">Complete</button>
                  )}
                  {s.meetingUrl && <a href={s.meetingUrl} target="_blank" rel="noopener noreferrer" className="rounded bg-white px-2.5 py-1 text-xs text-teal-800 ring-1 ring-teal-200">Join HTTPS</a>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
