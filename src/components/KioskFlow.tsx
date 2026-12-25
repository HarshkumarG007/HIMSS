"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Languages,
  Printer,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Ticket,
} from "lucide-react";
import { getPatientStrings, type PatientLocale } from "@/lib/i18n/patient-access";
import { QrCodeSvg } from "./QrCodeSvg";
import { DemoAcknowledgement } from "@/components/reality/DemoAcknowledgement";

interface SlotItem {
  id: string;
  departmentId: string;
  doctorId: string;
  serviceDateLocal: string;
  startAt: string;
  endAt: string;
  remainingSeats: number;
  department: { id: string; code: string; name: string };
  doctor: { id: string; name: string; speciality: string };
  roomCode: string | null;
}

interface DeptItem {
  id: string;
  code: string;
  name: string;
}

interface DoctorItem {
  id: string;
  name: string;
  speciality: string;
  departmentId: string | null;
}

interface ReceiptData {
  tokenDisplay: string;
  status: string;
  accessCodeOnce: string | null;
  facilityCode: string;
  facilityName: string;
  departmentName: string;
  doctorName: string;
  roomCode: string | null;
  serviceDateLocal: string;
  slotStartAt: string;
  slotEndAt: string;
}

const KIOSK_STORAGE_KEY = "himss_kiosk_device_token";
const IDLE_RESET_SECONDS = 60;

function formatLocalTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

function makeKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `kiosk-${globalThis.crypto.randomUUID()}`;
  }
  return `kiosk-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function KioskFlow({ initialLocale = "en" }: { initialLocale?: PatientLocale }) {
  const [locale, setLocale] = useState<PatientLocale>(initialLocale);
  const t = getPatientStrings(locale);

  const [deviceToken, setDeviceToken] = useState<string>("");
  const [pairInput, setPairInput] = useState("");
  const [mode, setMode] = useState<"walkin" | "checkin">("walkin");

  const [facilityName, setFacilityName] = useState("");
  const [departments, setDepartments] = useState<DeptItem[]>([]);
  const [doctors, setDoctors] = useState<DoctorItem[]>([]);
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [selectedDept, setSelectedDept] = useState("");
  const [selectedDoctor, setSelectedDoctor] = useState("");
  const [selectedSlotId, setSelectedSlotId] = useState("");

  const [form, setForm] = useState({
    fullName: "",
    phone: "",
    ageYears: "32",
    gender: "MALE" as "MALE" | "FEMALE" | "OTHER",
    visitType: "NEW" as "NEW" | "FOLLOW_UP",
    reason: "OPD Walk-in Consultation",
  });
  const [checkInCode, setCheckInCode] = useState("");
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [checkInSuccess, setCheckInSuccess] = useState<string | null>(null);
  const [idleSeconds, setIdleSeconds] = useState(IDLE_RESET_SECONDS);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoAck, setDemoAck] = useState(false);

  const clearPatientSession = useCallback(() => {
    setForm({
      fullName: "",
      phone: "",
      ageYears: "32",
      gender: "MALE",
      visitType: "NEW",
      reason: "OPD Walk-in Consultation",
    });
    setCheckInCode("");
    setReceipt(null);
    setCheckInSuccess(null);
    setSelectedSlotId("");
    setError(null);
    setIdleSeconds(IDLE_RESET_SECONDS);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/kiosk");
    }
  }, []);

  const loadSlotsWithToken = useCallback(async (tok: string) => {
    const res = await fetch("/api/kiosk/slots", {
      headers: { "x-kiosk-token": tok },
      cache: "no-store",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error?.message ?? "Invalid or revoked kiosk device token");
    }
    const json = (await res.json()) as {
      data: {
        facilityName: string;
        departments: DeptItem[];
        doctors: DoctorItem[];
        slots: SlotItem[];
      };
    };
    setFacilityName(json.data.facilityName);
    setDepartments(json.data.departments);
    setDoctors(json.data.doctors);
    setSlots(json.data.slots);
    setSelectedDept(json.data.departments[0]?.id ?? "");
  }, []);

  // Load device token from sessionStorage only (never staff cookies or localStorage)
  useEffect(() => {
    const saved = typeof window !== "undefined" ? window.sessionStorage.getItem(KIOSK_STORAGE_KEY) : null;
    if (!saved) return;
    let cancelled = false;
    fetch("/api/kiosk/slots", {
      headers: { "x-kiosk-token": saved },
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("Revoked");
        return (await res.json()) as {
          data: {
            facilityName: string;
            departments: DeptItem[];
            doctors: DoctorItem[];
            slots: SlotItem[];
          };
        };
      })
      .then((json) => {
        if (cancelled) return;
        setFacilityName(json.data.facilityName);
        setDepartments(json.data.departments);
        setDoctors(json.data.doctors);
        setSlots(json.data.slots);
        setSelectedDept(json.data.departments[0]?.id ?? "");
        setDeviceToken(saved);
      })
      .catch(() => {
        if (!cancelled) window.sessionStorage.removeItem(KIOSK_STORAGE_KEY);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Automatic 60s privacy idle reset when receipt or form data is present
  useEffect(() => {
    if (!deviceToken) return;
    const hasSensitiveState = Boolean(receipt || checkInSuccess || form.fullName || form.phone || checkInCode);
    if (!hasSensitiveState) return;

    const timer = window.setInterval(() => {
      setIdleSeconds((prev) => {
        if (prev <= 1) {
          clearPatientSession();
          return IDLE_RESET_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);

    const resetIdle = () => setIdleSeconds(IDLE_RESET_SECONDS);
    window.addEventListener("pointerdown", resetIdle);
    window.addEventListener("keydown", resetIdle);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", resetIdle);
      window.removeEventListener("keydown", resetIdle);
    };
  }, [deviceToken, receipt, checkInSuccess, form.fullName, form.phone, checkInCode, clearPatientSession]);

  async function handlePairDevice(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const trimmed = pairInput.trim();
    try {
      await loadSlotsWithToken(trimmed);
      window.sessionStorage.setItem(KIOSK_STORAGE_KEY, trimmed);
      setDeviceToken(trimmed);
      setPairInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed pairing kiosk device");
    } finally {
      setBusy(false);
    }
  }

  function handleUnpair() {
    window.sessionStorage.removeItem(KIOSK_STORAGE_KEY);
    setDeviceToken("");
    setSlots([]);
    clearPatientSession();
  }

  async function handleIssueWalkIn(e: React.FormEvent) {
    e.preventDefault();
    if (!demoAck) {
      setError("Please tick the demonstration acknowledgement box before submitting.");
      return;
    }
    if (!selectedSlotId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/kiosk/book", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-kiosk-token": deviceToken,
        },
        body: JSON.stringify({
          slotId: selectedSlotId,
          fullName: form.fullName,
          phone: form.phone,
          ageYears: Number(form.ageYears),
          gender: form.gender,
          visitType: form.visitType,
          reason: form.reason,
          idempotencyKey: makeKey(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.error?.message ?? "Failed generating token");
      }
      setReceipt(json.data as ReceiptData);
      setIdleSeconds(IDLE_RESET_SECONDS);
      // Immediately wipe raw patient PII from form inputs once receipt renders
      setForm((f) => ({ ...f, fullName: "", phone: "" }));
      await loadSlotsWithToken(deviceToken).catch(() => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed generating token");
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCheckInSuccess(null);
    try {
      const res = await fetch("/api/kiosk/check-in", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-kiosk-token": deviceToken,
        },
        body: JSON.stringify({ accessCode: checkInCode.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.error?.message ?? "Check-in failed");
      }
      setCheckInSuccess(`${json.data.tokenDisplay} — ${t.kioskCheckInDone}`);
      setCheckInCode("");
      setIdleSeconds(IDLE_RESET_SECONDS);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Check-in failed");
    } finally {
      setBusy(false);
    }
  }

  const filteredDoctors = doctors.filter(
    (d) => !selectedDept || !d.departmentId || d.departmentId === selectedDept
  );
  const filteredSlots = slots.filter(
    (s) =>
      (!selectedDept || s.departmentId === selectedDept) &&
      (!selectedDoctor || s.doctorId === selectedDoctor)
  );
  const trackingUrl =
    receipt?.accessCodeOnce && typeof window !== "undefined"
      ? `${window.location.origin}/queue/${receipt.accessCodeOnce}`
      : receipt?.accessCodeOnce
        ? `/queue/${receipt.accessCodeOnce}`
        : "";

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {/* Emergency Warning Banner (always visible, high contrast, non-printed) */}
      <div role="alert" className="no-print bg-red-800 px-4 py-3 text-white">
        <div className="mx-auto flex max-w-4xl items-start gap-3">
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
          <div>
            <p className="text-sm font-bold sm:text-base">{t.emergencyBanner}</p>
            <p className="text-xs text-red-100 sm:text-sm">{t.emergencySub}</p>
          </div>
        </div>
      </div>

      <header className="no-print border-b border-slate-300 bg-white px-4 py-4">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold text-teal-900 sm:text-2xl">{t.kioskTitle}</h1>
            <p className="text-xs text-slate-600 sm:text-sm">
              {facilityName ? `${facilityName} · ` : ""}
              {t.kioskSubtitle}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Languages className="h-5 w-5 text-slate-600" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setLocale("en")}
              className={`rounded-lg px-3.5 py-2 text-sm font-bold ${
                locale === "en" ? "bg-teal-800 text-white" : "bg-slate-200 text-slate-800"
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setLocale("hi")}
              className={`rounded-lg px-3.5 py-2 text-sm font-bold ${
                locale === "hi" ? "bg-teal-800 text-white" : "bg-slate-200 text-slate-800"
              }`}
            >
              हिन्दी
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-4xl p-4 sm:p-6">
        {error && (
          <div role="alert" className="no-print mb-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-900">
            {error}
          </div>
        )}

        {!deviceToken ? (
          <section className="mx-auto max-w-lg rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <ShieldCheck className="h-5 w-5 text-teal-700" aria-hidden="true" />
              {t.kioskPairTitle}
            </h2>
            <p className="mt-2 text-sm text-slate-600">{t.kioskPairDesc}</p>
            <form onSubmit={(e) => void handlePairDevice(e)} className="mt-4 space-y-4">
              <div>
                <label htmlFor="kiosk-device-token" className="block text-sm font-semibold text-slate-800">
                  {t.kioskTokenLabel}
                </label>
                <input
                  id="kiosk-device-token"
                  type="password"
                  required
                  minLength={16}
                  autoComplete="off"
                  value={pairInput}
                  onChange={(e) => setPairInput(e.target.value)}
                  className="mt-1 w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-base text-slate-900"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-teal-800 px-5 py-3.5 text-base font-bold text-white hover:bg-teal-900 disabled:opacity-60"
              >
                {t.kioskPairButton}
              </button>
            </form>
          </section>
        ) : receipt ? (
          <section className="thermal-receipt mx-auto max-w-md rounded-2xl border-2 border-slate-800 bg-white p-6 text-center shadow-md">
            <p className="text-xs font-bold uppercase tracking-widest text-slate-600">
              {receipt.facilityName}
            </p>
            <h2 className="mt-2 text-sm font-semibold text-slate-700">{t.tokenHeading}</h2>
            <p className="mt-1 text-5xl font-black tracking-tight text-slate-950">
              {receipt.tokenDisplay}
            </p>
            <div className="mt-4 space-y-1 text-sm text-slate-800">
              <p className="font-bold">{receipt.doctorName}</p>
              <p>{receipt.departmentName}{receipt.roomCode ? ` · ${t.tvRoom} ${receipt.roomCode}` : ""}</p>
              <p>
                {receipt.serviceDateLocal} · {formatLocalTime(receipt.slotStartAt)} – {formatLocalTime(receipt.slotEndAt)}
              </p>
            </div>
            {trackingUrl && (
              <div className="mt-5 flex flex-col items-center gap-2">
                <QrCodeSvg value={trackingUrl} label={t.scanToTrack} className="h-44 w-44" />
                <p className="max-w-xs text-xs text-slate-600">{t.scanToTrack}</p>
              </div>
            )}
            <div className="no-print mt-6 space-y-2.5">
              <p className="text-xs font-medium text-amber-900">
                {t.idleResetNotice} {idleSeconds}s
              </p>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-800 px-5 py-3 text-base font-bold text-white hover:bg-teal-900"
              >
                <Printer className="h-5 w-5" aria-hidden="true" />
                {t.printReceipt}
              </button>
              <button
                type="button"
                onClick={clearPatientSession}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-5 py-3 text-base font-bold text-slate-800 hover:bg-slate-50"
              >
                <RotateCcw className="h-5 w-5" aria-hidden="true" />
                {t.startNewSession}
              </button>
              {receipt.accessCodeOnce && (
                <Link
                  href={`/queue/${receipt.accessCodeOnce}`}
                  className="block pt-1 text-xs font-semibold text-teal-800 underline"
                >
                  {t.openTracker}
                </Link>
              )}
            </div>
          </section>
        ) : (
          <section className="space-y-5">
            <div className="no-print flex flex-wrap items-center justify-between gap-2">
              <div role="tablist" className="flex flex-wrap gap-2">
                <button
                  role="tab"
                  type="button"
                  aria-selected={mode === "walkin"}
                  onClick={() => setMode("walkin")}
                  className={`inline-flex items-center gap-2 rounded-xl px-5 py-3 text-base font-bold ${
                    mode === "walkin" ? "bg-teal-800 text-white" : "bg-white text-slate-800 ring-1 ring-slate-300"
                  }`}
                >
                  <Ticket className="h-5 w-5" aria-hidden="true" />
                  {t.kioskWalkInTab}
                </button>
                <button
                  role="tab"
                  type="button"
                  aria-selected={mode === "checkin"}
                  onClick={() => setMode("checkin")}
                  className={`inline-flex items-center gap-2 rounded-xl px-5 py-3 text-base font-bold ${
                    mode === "checkin" ? "bg-teal-800 text-white" : "bg-white text-slate-800 ring-1 ring-slate-300"
                  }`}
                >
                  <QrCode className="h-5 w-5" aria-hidden="true" />
                  {t.kioskCheckInTab}
                </button>
              </div>
              <button
                type="button"
                onClick={handleUnpair}
                className="text-xs font-medium text-slate-500 underline"
              >
                Unpair device
              </button>
            </div>

            {mode === "checkin" ? (
              <form onSubmit={(e) => void handleCheckIn(e)} className="rounded-2xl border border-slate-300 bg-white p-6 shadow-sm space-y-4">
                {checkInSuccess && (
                  <div aria-live="polite" className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-base font-bold text-emerald-900">
                    {checkInSuccess}
                  </div>
                )}
                <div>
                  <label htmlFor="kiosk-checkin-code" className="block text-base font-semibold text-slate-800">
                    {t.kioskCheckInCode}
                  </label>
                  <input
                    id="kiosk-checkin-code"
                    required
                    minLength={16}
                    autoComplete="off"
                    value={checkInCode}
                    onChange={(e) => setCheckInCode(e.target.value)}
                    className="mt-2 w-full rounded-xl border-2 border-slate-300 px-4 py-3.5 text-lg font-mono text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-teal-800 px-5 py-4 text-lg font-bold text-white hover:bg-teal-900 disabled:opacity-60"
                >
                  {t.kioskCheckInButton}
                </button>
              </form>
            ) : (
              <form onSubmit={(e) => void handleIssueWalkIn(e)} className="rounded-2xl border border-slate-300 bg-white p-6 shadow-sm space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="kiosk-dept" className="block text-sm font-semibold text-slate-800">
                      {t.department}
                    </label>
                    <select
                      id="kiosk-dept"
                      value={selectedDept}
                      onChange={(e) => {
                        setSelectedDept(e.target.value);
                        setSelectedDoctor("");
                        setSelectedSlotId("");
                      }}
                      className="mt-1 w-full rounded-xl border-2 border-slate-300 bg-white px-4 py-3 text-base text-slate-900"
                    >
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="kiosk-doctor" className="block text-sm font-semibold text-slate-800">
                      {t.doctor}
                    </label>
                    <select
                      id="kiosk-doctor"
                      value={selectedDoctor}
                      onChange={(e) => {
                        setSelectedDoctor(e.target.value);
                        setSelectedSlotId("");
                      }}
                      className="mt-1 w-full rounded-xl border-2 border-slate-300 bg-white px-4 py-3 text-base text-slate-900"
                    >
                      <option value="">{t.anyDoctor}</option>
                      {filteredDoctors.map((doc) => (
                        <option key={doc.id} value={doc.id}>{doc.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="kiosk-slot" className="block text-sm font-semibold text-slate-800">
                    {t.slot}
                  </label>
                  <select
                    id="kiosk-slot"
                    required
                    value={selectedSlotId}
                    onChange={(e) => setSelectedSlotId(e.target.value)}
                    className="mt-1 w-full rounded-xl border-2 border-slate-300 bg-white px-4 py-3 text-base text-slate-900"
                  >
                    <option value="">{filteredSlots.length === 0 ? t.noSlots : "--"}</option>
                    {filteredSlots.map((s) => (
                      <option key={s.id} value={s.id}>
                        {formatLocalTime(s.startAt)}–{formatLocalTime(s.endAt)} · {s.doctor.name} ({s.remainingSeats} {t.seatsLeft})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="kiosk-name" className="block text-sm font-semibold text-slate-800">
                      {t.fullName}
                    </label>
                    <input
                      id="kiosk-name"
                      required
                      minLength={2}
                      autoComplete="off"
                      value={form.fullName}
                      onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                      className="mt-1 w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-base text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="kiosk-phone" className="block text-sm font-semibold text-slate-800">
                      {t.phone}
                    </label>
                    <input
                      id="kiosk-phone"
                      type="tel"
                      required
                      autoComplete="off"
                      value={form.phone}
                      onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                      className="mt-1 w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-base text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="kiosk-age" className="block text-sm font-semibold text-slate-800">
                      {t.ageYears}
                    </label>
                    <input
                      id="kiosk-age"
                      type="number"
                      min={0}
                      max={125}
                      required
                      value={form.ageYears}
                      onChange={(e) => setForm((f) => ({ ...f, ageYears: e.target.value }))}
                      className="mt-1 w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-base text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="kiosk-gender" className="block text-sm font-semibold text-slate-800">
                      {t.gender}
                    </label>
                    <select
                      id="kiosk-gender"
                      value={form.gender}
                      onChange={(e) => setForm((f) => ({ ...f, gender: e.target.value as "MALE" | "FEMALE" | "OTHER" }))}
                      className="mt-1 w-full rounded-xl border-2 border-slate-300 bg-white px-4 py-3 text-base text-slate-900"
                    >
                      <option value="MALE">{t.male}</option>
                      <option value="FEMALE">{t.female}</option>
                      <option value="OTHER">{t.other}</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="kiosk-visit" className="block text-sm font-semibold text-slate-800">
                      {t.visitType}
                    </label>
                    <select
                      id="kiosk-visit"
                      value={form.visitType}
                      onChange={(e) => setForm((f) => ({ ...f, visitType: e.target.value as "NEW" | "FOLLOW_UP" }))}
                      className="mt-1 w-full rounded-xl border-2 border-slate-300 bg-white px-4 py-3 text-base text-slate-900"
                    >
                      <option value="NEW">{t.newVisit}</option>
                      <option value="FOLLOW_UP">{t.followUpVisit}</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="kiosk-reason" className="block text-sm font-semibold text-slate-800">
                      {t.reason}
                    </label>
                    <input
                      id="kiosk-reason"
                      required
                      minLength={3}
                      value={form.reason}
                      onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                      className="mt-1 w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-base text-slate-900"
                    />
                  </div>
                </div>

                <DemoAcknowledgement
                  id="kiosk-demo-ack"
                  checked={demoAck}
                  onChange={setDemoAck}
                  compact
                />

                <button
                  type="submit"
                  disabled={busy || !demoAck || !selectedSlotId}
                  className="w-full rounded-xl bg-teal-800 px-5 py-4 text-lg font-bold text-white shadow-sm hover:bg-teal-900 disabled:opacity-50"
                >
                  {t.submit}
                </button>
              </form>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
