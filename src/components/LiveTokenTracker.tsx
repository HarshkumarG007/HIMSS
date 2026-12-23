"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Clock, Languages, ShieldCheck } from "lucide-react";
import { getPatientStrings, type PatientLocale } from "@/lib/i18n/patient-access";
import { StatusBadge } from "./StatusBadge";

interface TrackerData {
  etag: string;
  facilityCode: string;
  facilityName: string;
  departmentName: string;
  doctorName: string;
  roomCode: string | null;
  serviceDateLocal: string;
  slotStartAt: string;
  slotEndAt: string;
  tokenDisplay: string;
  status: string;
  currentTokenDisplay: string | null;
  peopleAhead: number | null;
  etaMinMinutes: number | null;
  etaMaxMinutes: number | null;
  delayMinutes: number;
  version: number;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

export function LiveTokenTracker({
  code,
  initialLocale = "en",
}: {
  code: string;
  initialLocale?: PatientLocale;
}) {
  const [locale, setLocale] = useState<PatientLocale>(initialLocale);
  const t = getPatientStrings(locale);

  const [data, setData] = useState<TrackerData | null>(null);
  const [notFoundErr, setNotFoundErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const etagRef = useRef<string | null>(null);
  const terminalRef = useRef(false);

  const poll = useCallback(async (force = false) => {
    if (terminalRef.current && !force) return;
    const headers: HeadersInit = {};
    if (!force && etagRef.current) headers["If-None-Match"] = etagRef.current;
    const res = await fetch(`/api/public/queue/${encodeURIComponent(code)}`, {
      headers,
      cache: "no-store",
    });
    if (res.status === 304) return;
    if (res.status === 404) {
      terminalRef.current = true;
      setNotFoundErr(true);
      setData(null);
      return;
    }
    if (!res.ok) return;
    const json = (await res.json()) as { data: TrackerData };
    terminalRef.current = false;
    etagRef.current = res.headers.get("ETag") ?? json.data.etag;
    setNotFoundErr(false);
    setData(json.data);
  }, [code]);

  useEffect(() => {
    terminalRef.current = false;
    let active = true;
    const initTimer = window.setTimeout(() => {
      if (active) void poll(true);
    }, 0);
    const tick = () => {
      if (!active || document.hidden || terminalRef.current) return;
      void poll(false);
    };
    const timer = window.setInterval(tick, 4000);
    const onVis = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      active = false;
      window.clearTimeout(initTimer);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [poll]);

  async function handleCancel() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/queue/${encodeURIComponent(code)}/cancel`, {
        method: "POST",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message ?? "Cancellation failed");
      setNotice(t.cancelledConfirm);
      etagRef.current = null;
      await poll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancellation failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white px-4 py-4">
        <div className="mx-auto flex max-w-lg items-center justify-between gap-2">
          <h1 className="text-lg font-extrabold text-teal-900">{t.trackerTitle}</h1>
          <div className="flex items-center gap-1">
            <Languages className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setLocale("en")}
              className={`rounded px-2.5 py-1 text-xs font-bold ${
                locale === "en" ? "bg-teal-800 text-white" : "bg-slate-200 text-slate-800"
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => setLocale("hi")}
              className={`rounded px-2.5 py-1 text-xs font-bold ${
                locale === "hi" ? "bg-teal-800 text-white" : "bg-slate-200 text-slate-800"
              }`}
            >
              हिन्दी
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-lg space-y-4 p-4">
        {notice && (
          <div aria-live="polite" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-sm font-medium text-emerald-900">
            {notice}
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
            {error}
          </div>
        )}

        {notFoundErr ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-700 shadow-sm">
            {t.notFoundCode}
          </div>
        ) : !data ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
            Loading live status…
          </div>
        ) : (
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {data.facilityName}
                </p>
                <p className="text-sm font-bold text-slate-900">{data.doctorName}</p>
                <p className="text-xs text-slate-600">
                  {data.departmentName}
                  {data.roomCode ? ` · ${t.tvRoom} ${data.roomCode}` : ""}
                </p>
              </div>
              <StatusBadge status={data.status} />
            </div>

            <div className="rounded-xl bg-teal-50 p-4 text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
                {t.yourToken}
              </p>
              <p className="mt-1 text-5xl font-black text-teal-950">{data.tokenDisplay}</p>
              <p className="mt-1 text-xs text-teal-900">
                {data.serviceDateLocal} · {formatTime(data.slotStartAt)}–{formatTime(data.slotEndAt)}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="rounded-xl border border-slate-200 p-3">
                <p className="text-xs text-slate-500">{t.nowServing}</p>
                <p className="mt-1 text-2xl font-extrabold text-slate-900">
                  {data.currentTokenDisplay ?? "—"}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3">
                <p className="text-xs text-slate-500">{t.peopleAhead}</p>
                <p className="mt-1 text-2xl font-extrabold text-slate-900">
                  {data.peopleAhead !== null ? data.peopleAhead : "—"}
                </p>
              </div>
            </div>

            {data.etaMinMinutes !== null && data.etaMaxMinutes !== null && (
              <div className="flex items-center justify-center gap-2 rounded-xl bg-slate-100 p-3 text-sm font-semibold text-slate-800">
                <Clock className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>
                  {t.estimatedWait}: {data.etaMinMinutes}–{data.etaMaxMinutes} {t.minutes}
                </span>
              </div>
            )}

            {data.delayMinutes > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-center text-xs font-semibold text-amber-950">
                {t.delayNotice} {data.delayMinutes} {t.minutes}
              </div>
            )}

            <p className="text-xs text-slate-600">{t.arrivalInstructions}</p>

            {(data.status === "ISSUED" || data.status === "WAITING") && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCancel()}
                className="w-full rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-sm font-bold text-red-800 hover:bg-red-100 disabled:opacity-60"
              >
                {t.cancelBooking}
              </button>
            )}

            <p className="flex items-center justify-center gap-1.5 border-t border-slate-100 pt-3 text-xs text-slate-500">
              <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>{t.trackerPrivacyNote}</span>
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
