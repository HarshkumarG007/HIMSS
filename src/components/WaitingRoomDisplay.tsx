"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Languages, ShieldCheck } from "lucide-react";
import { getPatientStrings, type PatientLocale } from "@/lib/i18n/patient-access";

interface BoardRow {
  departmentCode: string;
  departmentName: string;
  doctorName: string;
  roomCode: string | null;
  status: string;
  delayMinutes: number;
  nowServing: string | null;
  nextTokens: string[];
  waitingCount: number;
}

interface DisplayPayload {
  etag: string;
  facilityCode: string;
  facilityName: string;
  announcement: string | null;
  serviceDateLocal: string;
  boards: BoardRow[];
}

export function WaitingRoomDisplay({
  facilityCode,
  initialLocale = "en",
}: {
  facilityCode: string;
  initialLocale?: PatientLocale;
}) {
  const [locale, setLocale] = useState<PatientLocale>(initialLocale);
  const t = getPatientStrings(locale);

  const [board, setBoard] = useState<DisplayPayload | null>(null);
  const [error, setError] = useState(false);
  const etagRef = useRef<string | null>(null);

  const poll = useCallback(async () => {
    const headers: HeadersInit = {};
    if (etagRef.current) headers["If-None-Match"] = etagRef.current;
    const res = await fetch(
      `/api/public/display/${encodeURIComponent(facilityCode)}`,
      { headers }
    );
    if (res.status === 304) return;
    if (!res.ok) {
      setError(true);
      return;
    }
    const json = (await res.json()) as { data: DisplayPayload };
    etagRef.current = res.headers.get("ETag") ?? json.data.etag;
    setError(false);
    setBoard(json.data);
  }, [facilityCode]);

  useEffect(() => {
    let active = true;
    const initTimer = window.setTimeout(() => {
      if (active) void poll();
    }, 0);
    const tick = () => {
      if (!active || document.hidden) return;
      void poll();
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

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <header className="border-b border-slate-800 bg-slate-900 px-6 py-4">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-black tracking-tight text-teal-300 sm:text-3xl">
              {board?.facilityName ?? facilityCode.toUpperCase()} — {t.tvTitle}
            </h1>
            {board && (
              <p className="text-sm text-slate-400">{board.serviceDateLocal}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Languages className="h-5 w-5 text-slate-400" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setLocale("en")}
              className={`rounded-md px-3 py-1.5 text-xs font-bold ${
                locale === "en" ? "bg-teal-500 text-slate-950" : "bg-slate-800 text-slate-200"
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setLocale("hi")}
              className={`rounded-md px-3 py-1.5 text-xs font-bold ${
                locale === "hi" ? "bg-teal-500 text-slate-950" : "bg-slate-800 text-slate-200"
              }`}
            >
              हिन्दी
            </button>
          </div>
        </div>
      </header>

      {board?.announcement && (
        <div className="bg-amber-400 px-6 py-2.5 text-center text-base font-bold text-slate-950">
          {board.announcement}
        </div>
      )}

      <main id="main-content" className="mx-auto max-w-7xl p-6">
        {error ? (
          <div className="rounded-2xl border border-red-700 bg-red-950/60 p-8 text-center text-lg text-red-200">
            Hospital display temporarily unavailable.
          </div>
        ) : !board || board.boards.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-12 text-center text-xl font-semibold text-slate-300">
            {t.tvNoActive}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {board.boards.map((row) => (
              <section
                key={`${row.departmentCode}-${row.doctorName}`}
                className="rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-lg"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-teal-300">
                      {row.departmentName}
                    </p>
                    <h2 className="mt-1 text-xl font-bold text-white">{row.doctorName}</h2>
                    {row.roomCode && (
                      <p className="text-sm text-slate-400">
                        {t.tvRoom} {row.roomCode}
                      </p>
                    )}
                  </div>
                  <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-bold text-slate-200">
                    {t.tvWaiting}: {row.waitingCount}
                  </span>
                </div>

                <div className="mt-5 rounded-xl bg-teal-950/80 p-5 text-center ring-1 ring-teal-700">
                  <p className="text-xs font-bold uppercase tracking-widest text-teal-300">
                    {t.nowServing}
                  </p>
                  <p className="mt-1 text-5xl font-black tracking-tight text-white">
                    {row.nowServing ?? "—"}
                  </p>
                </div>

                <div className="mt-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                    {t.tvNextUp}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {row.nextTokens.length === 0 ? (
                      <span className="text-sm text-slate-500">—</span>
                    ) : (
                      row.nextTokens.map((tok) => (
                        <span
                          key={tok}
                          className="rounded-lg bg-slate-800 px-3 py-1.5 text-lg font-extrabold text-amber-300"
                        >
                          {tok}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                {row.delayMinutes > 0 && (
                  <p className="mt-4 rounded-lg bg-amber-500/20 px-3 py-1.5 text-center text-xs font-bold text-amber-300">
                    {t.delayNotice} {row.delayMinutes} {t.minutes}
                  </p>
                )}
              </section>
            ))}
          </div>
        )}

        <footer className="mt-8 flex items-center justify-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="h-4 w-4 text-teal-500" aria-hidden="true" />
          <span>{t.tvPrivacyFooter}</span>
        </footer>
      </main>
    </div>
  );
}
