"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { AlertTriangle, CalendarClock, Languages, ShieldAlert } from "lucide-react";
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

interface BookingResult {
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
  verificationMode: string;
  isDemoVerificationStub: boolean;
}

function todayLocal(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

function makeIdemKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `guest-${globalThis.crypto.randomUUID()}`;
  }
  return `guest-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function RemoteBookingFlow({
  initialLocale = "en",
  isDemoOtpMode = false,
}: {
  initialLocale?: PatientLocale;
  isDemoOtpMode?: boolean;
}) {
  const [locale, setLocale] = useState<PatientLocale>(initialLocale);
  const t = getPatientStrings(locale);

  const [facilityCode, setFacilityCode] = useState("MAIN");
  const [date, setDate] = useState(todayLocal);
  const [facilityName, setFacilityName] = useState("");
  const [departments, setDepartments] = useState<DeptItem[]>([]);
  const [doctors, setDoctors] = useState<DoctorItem[]>([]);
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [demoAck, setDemoAck] = useState(false);
  const [selectedDept, setSelectedDept] = useState("");
  const [selectedDoctor, setSelectedDoctor] = useState("");
  const [selectedSlotId, setSelectedSlotId] = useState("");

  const [form, setForm] = useState({
    fullName: "",
    phone: "",
    ageYears: "30",
    gender: "MALE" as "MALE" | "FEMALE" | "OTHER",
    visitType: "NEW" as "NEW" | "FOLLOW_UP",
    reason: "OPD Consultation",
    challengeId: "",
    verificationCode: "",
    smsConsent: false,
    honeypot: "",
  });

  const [otpSent, setOtpSent] = useState(false);
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<BookingResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idemKeyRef = useRef<string | null>(null);

  async function handleLoadSlots() {
    setBusy(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        facilityCode: facilityCode.trim().toUpperCase(),
        date,
      });
      const res = await fetch(`/api/public/slots?${qs.toString()}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed loading available slots");
      setFacilityName(json.data.facilityName);
      setDepartments(json.data.departments);
      setDoctors(json.data.doctors);
      setSlots(json.data.slots);
      setSelectedDept(json.data.departments[0]?.id ?? "");
      setSelectedDoctor("");
      setSelectedSlotId("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed loading slots");
    } finally {
      setBusy(false);
    }
  }

  async function handleSendOtp() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/public/guest/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          facilityCode: facilityCode.trim().toUpperCase(),
          phone: form.phone,
          honeypot: form.honeypot,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed sending verification code");
      setForm((f) => ({
        ...f,
        challengeId: String(json?.data?.challengeId ?? ""),
        verificationCode: "",
      }));
      setDevOtpHint(typeof json?.data?.demoCodeHint === "string" ? json.data.demoCodeHint : null);
      idemKeyRef.current = null;
      setOtpSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed sending OTP");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!demoAck) {
      setError("Please tick the demonstration acknowledgement box before submitting.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (!idemKeyRef.current) {
        idemKeyRef.current = makeIdemKey();
      }
      const res = await fetch("/api/public/guest/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          facilityCode: facilityCode.trim().toUpperCase(),
          slotId: selectedSlotId,
          fullName: form.fullName,
          phone: form.phone,
          ageYears: Number(form.ageYears),
          gender: form.gender,
          visitType: form.visitType,
          reason: form.reason,
          challengeId: form.challengeId,
          verificationCode: form.verificationCode,
          ...(form.smsConsent ? { smsConsent: true } : {}),
          idempotencyKey: idemKeyRef.current,
          honeypot: form.honeypot,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message ?? "Booking failed");
      idemKeyRef.current = null;
      setConfirmation(json.data as BookingResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Booking failed");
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
  const trackerUrl =
    confirmation?.accessCodeOnce && typeof window !== "undefined"
      ? `${window.location.origin}/queue/${confirmation.accessCodeOnce}`
      : confirmation?.accessCodeOnce
        ? `/queue/${confirmation.accessCodeOnce}`
        : "";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div role="alert" className="bg-red-800 px-4 py-2.5 text-xs font-semibold text-white sm:text-sm">
        <div className="mx-auto flex max-w-3xl items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t.emergencyBanner}</span>
        </div>
      </div>

      <header className="border-b border-slate-200 bg-white px-4 py-4">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-extrabold text-teal-900 sm:text-2xl">
              <CalendarClock className="h-6 w-6" aria-hidden="true" />
              <span>{t.bookTitle}</span>
            </h1>
            <p className="mt-0.5 text-xs text-slate-600 sm:text-sm">{t.bookSubtitle}</p>
          </div>
          <div className="flex items-center gap-1.5">
            <Languages className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setLocale("en")}
              className={`rounded-md px-3 py-1.5 text-xs font-bold ${
                locale === "en" ? "bg-teal-800 text-white" : "bg-slate-200 text-slate-800"
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setLocale("hi")}
              className={`rounded-md px-3 py-1.5 text-xs font-bold ${
                locale === "hi" ? "bg-teal-800 text-white" : "bg-slate-200 text-slate-800"
              }`}
            >
              हिन्दी
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 sm:text-sm">
          {(isDemoOtpMode || Boolean(confirmation?.isDemoVerificationStub)) && (
            <p className="mb-1 flex items-start gap-2 font-medium">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t.demoOtpNotice}</span>
            </p>
          )}
          <p className="text-amber-900">{t.bookReservationNote}</p>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            {error}
          </div>
        )}

        {confirmation ? (
          <section className="rounded-2xl border border-emerald-300 bg-white p-6 text-center shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-800">
              {confirmation.facilityName} · {confirmation.status}
            </p>
            <p className="mt-2 text-4xl font-black text-slate-950">{confirmation.tokenDisplay}</p>
            <p className="mt-2 text-sm text-slate-700">
              {confirmation.doctorName} · {confirmation.departmentName}
            </p>
            <p className="text-sm text-slate-600">
              {confirmation.serviceDateLocal} · {formatTime(confirmation.slotStartAt)}–{formatTime(confirmation.slotEndAt)}
            </p>
            {trackerUrl && (
              <div className="mt-5 flex flex-col items-center gap-2">
                <QrCodeSvg value={trackerUrl} label={t.scanToTrack} className="h-44 w-44" />
                <p className="max-w-xs text-xs text-slate-600">{t.scanToTrack}</p>
                <Link
                  href={`/queue/${confirmation.accessCodeOnce}`}
                  className="mt-2 inline-flex rounded-lg bg-teal-800 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-900"
                >
                  {t.openTracker}
                </Link>
              </div>
            )}
            <p className="mt-4 text-xs text-slate-600">{t.arrivalInstructions}</p>
          </section>
        ) : (
          <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="book-facility" className="block text-sm font-medium text-slate-700">
                  {t.facilityCode}
                </label>
                <input
                  id="book-facility"
                  value={facilityCode}
                  onChange={(e) => setFacilityCode(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="book-date" className="block text-sm font-medium text-slate-700">
                  {t.date}
                </label>
                <input
                  id="book-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLoadSlots()}
                  className="w-full rounded-lg bg-teal-800 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-900 disabled:opacity-60"
                >
                  {t.loadSlots}
                </button>
              </div>
            </div>

            {facilityName && (
              <form onSubmit={(e) => void handleConfirmBooking(e)} className="space-y-4 border-t border-slate-200 pt-4">
                <p className="text-sm font-semibold text-teal-900">{facilityName}</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="book-dept" className="block text-sm font-medium text-slate-700">
                      {t.department}
                    </label>
                    <select
                      id="book-dept"
                      value={selectedDept}
                      onChange={(e) => {
                        setSelectedDept(e.target.value);
                        setSelectedDoctor("");
                        setSelectedSlotId("");
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="book-doc" className="block text-sm font-medium text-slate-700">
                      {t.doctor}
                    </label>
                    <select
                      id="book-doc"
                      value={selectedDoctor}
                      onChange={(e) => {
                        setSelectedDoctor(e.target.value);
                        setSelectedSlotId("");
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="">{t.anyDoctor}</option>
                      {filteredDoctors.map((doc) => (
                        <option key={doc.id} value={doc.id}>{doc.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="book-slot" className="block text-sm font-medium text-slate-700">
                    {t.slot}
                  </label>
                  <select
                    id="book-slot"
                    required
                    value={selectedSlotId}
                    onChange={(e) => setSelectedSlotId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="">{filteredSlots.length === 0 ? t.noSlots : "--"}</option>
                    {filteredSlots.map((s) => (
                      <option key={s.id} value={s.id}>
                        {formatTime(s.startAt)}–{formatTime(s.endAt)} · {s.doctor.name} ({s.remainingSeats} {t.seatsLeft})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Anti-bot honeypot field (hidden cleanly via sr-only, zero inline style) */}
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="book-website">Website</label>
                  <input
                    id="book-website"
                    tabIndex={-1}
                    autoComplete="off"
                    value={form.honeypot}
                    onChange={(e) => setForm((f) => ({ ...f, honeypot: e.target.value }))}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="book-name" className="block text-sm font-medium text-slate-700">
                      {t.fullName}
                    </label>
                    <input
                      id="book-name"
                      required
                      minLength={2}
                      value={form.fullName}
                      onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="book-phone" className="block text-sm font-medium text-slate-700">
                      {t.phone}
                    </label>
                    <input
                      id="book-phone"
                      type="tel"
                      required
                      value={form.phone}
                      onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="book-age" className="block text-sm font-medium text-slate-700">
                      {t.ageYears}
                    </label>
                    <input
                      id="book-age"
                      type="number"
                      min={0}
                      max={125}
                      required
                      value={form.ageYears}
                      onChange={(e) => setForm((f) => ({ ...f, ageYears: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="book-gender" className="block text-sm font-medium text-slate-700">
                      {t.gender}
                    </label>
                    <select
                      id="book-gender"
                      value={form.gender}
                      onChange={(e) => setForm((f) => ({ ...f, gender: e.target.value as "MALE" | "FEMALE" | "OTHER" }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="MALE">{t.male}</option>
                      <option value="FEMALE">{t.female}</option>
                      <option value="OTHER">{t.other}</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="book-visit" className="block text-sm font-medium text-slate-700">
                      {t.visitType}
                    </label>
                    <select
                      id="book-visit"
                      value={form.visitType}
                      onChange={(e) => setForm((f) => ({ ...f, visitType: e.target.value as "NEW" | "FOLLOW_UP" }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="NEW">{t.newVisit}</option>
                      <option value="FOLLOW_UP">{t.followUpVisit}</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="book-reason" className="block text-sm font-medium text-slate-700">
                      {t.reason}
                    </label>
                    <input
                      id="book-reason"
                      required
                      minLength={3}
                      value={form.reason}
                      onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-end">
                  <button
                    type="button"
                    disabled={busy || form.phone.trim().length < 7}
                    onClick={() => void handleSendOtp()}
                    className="rounded-lg border border-teal-700 bg-white px-4 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                  >
                    {t.sendOtp}
                  </button>
                  <div className="flex-1">
                    <label htmlFor="book-otp" className="block text-xs font-semibold text-slate-700">
                      {t.otpCode} {otpSent ? `(${devOtpHint ? `dev: ${devOtpHint}` : t.otpHint})` : ""}
                    </label>
                    <input
                      id="book-otp"
                      required
                      minLength={6}
                      maxLength={6}
                      inputMode="numeric"
                      pattern="\d{6}"
                      placeholder="123456"
                      value={form.verificationCode}
                      onChange={(e) => setForm((f) => ({ ...f, verificationCode: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900"
                    />
                  </div>
                </div>

                <label htmlFor="book-sms-consent" className="flex items-start gap-2 text-xs text-slate-700">
                  <input
                    id="book-sms-consent"
                    type="checkbox"
                    checked={form.smsConsent}
                    onChange={(e) => setForm((f) => ({ ...f, smsConsent: e.target.checked }))}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-800"
                  />
                  <span>{t.smsConsentLabel}</span>
                </label>

                <DemoAcknowledgement
                  id="book-demo-ack"
                  checked={demoAck}
                  onChange={setDemoAck}
                  compact
                />

                <button
                  type="submit"
                  disabled={busy || !demoAck || !selectedSlotId || !form.challengeId || form.verificationCode.length !== 6}
                  className="w-full rounded-xl bg-teal-800 px-5 py-3 text-base font-bold text-white hover:bg-teal-900 disabled:opacity-50"
                >
                  {t.confirmBooking}
                </button>
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
