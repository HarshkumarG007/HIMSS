"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Activity, AlertCircle, CheckCircle2, KeyRound, Lock, Mail, ShieldCheck } from "lucide-react";
import { getSafePostLoginPath } from "@/lib/redirect";
import { DemoAcknowledgement } from "@/components/reality/DemoAcknowledgement";
import { APP_BRAND_NAME, NON_AFFILIATION_NOTICE } from "@/lib/reality/demo-enforcement";

export interface DemoAccountOption {
  readonly label: string;
  readonly email: string;
  readonly password: string;
  readonly note: string;
}

type LoginStep = "PASSWORD" | "MFA_CHALLENGE" | "MFA_ENROLL_REQUIRED" | "MFA_RECOVERY_SAVED";

interface EnrollData {
  secret: string;
  qr: { viewBoxSize: number; path: string };
}

export function LoginForm({
  demoLoginEnabled = false,
  demoAccounts = [],
}: {
  demoLoginEnabled?: boolean;
  demoAccounts?: readonly DemoAccountOption[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") || "/dashboard";

  const [step, setStep] = useState<LoginStep>("PASSWORD");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [enrollData, setEnrollData] = useState<EnrollData | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [demoAck, setDemoAck] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!demoAck) {
      setError("Please tick the demonstration acknowledgement box before signing in.");
      return;
    }
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message || "Sign in failed. Please try again.");
        return;
      }

      if (json?.data?.mfaRequired && json?.data?.challengeToken) {
        const token = String(json.data.challengeToken);
        setChallengeToken(token);
        setMfaCode("");
        setUseRecovery(false);
        if (json.data.purpose === "ENROLL_REQUIRED") {
          const enrollRes = await fetch("/api/auth/mfa/enroll", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ challengeToken: token }),
          });
          const enrollJson = await enrollRes.json();
          if (!enrollRes.ok) {
            setError(enrollJson?.error?.message || "Unable to start mandatory MFA enrollment.");
            return;
          }
          setEnrollData(enrollJson.data as EnrollData);
          setStep("MFA_ENROLL_REQUIRED");
        } else {
          setStep("MFA_CHALLENGE");
        }
        return;
      }

      router.push(getSafePostLoginPath(nextPath));
      router.refresh();
    } catch {
      setError("Network error while signing in. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleMfaVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!challengeToken) return;
    setError(null);
    setLoading(true);
    try {
      const payload = useRecovery
        ? { challengeToken, recoveryCode: mfaCode.trim() }
        : { challengeToken, code: mfaCode.trim() };
      const res = await fetch("/api/auth/mfa/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message || "Verification failed.");
        return;
      }
      router.push(getSafePostLoginPath(nextPath));
      router.refresh();
    } catch {
      setError("Network error during MFA verification.");
    } finally {
      setLoading(false);
    }
  }

  async function handleMandatoryEnrollVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!challengeToken) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/mfa/verify-enrollment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeToken, code: mfaCode.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message || "MFA enrollment verification failed.");
        return;
      }
      setRecoveryCodes((json?.data?.recoveryCodes ?? []) as string[]);
      setEnrollData(null);
      setStep("MFA_RECOVERY_SAVED");
    } catch {
      setError("Network error while completing MFA enrollment.");
    } finally {
      setLoading(false);
    }
  }

  function resetToPassword() {
    setStep("PASSWORD");
    setChallengeToken(null);
    setMfaCode("");
    setUseRecovery(false);
    setEnrollData(null);
    setError(null);
  }

  return (
    <div className="w-full max-w-md space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-700 text-white">
            <Activity className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-slate-900">{APP_BRAND_NAME}</h1>
            <p className="text-xs text-slate-600">
              Unvalidated Hospital Software Prototype (REALITY FIRST)
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {step === "PASSWORD" && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-slate-700">
                Email Address
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-500"
                  aria-hidden="true"
                />
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={demoLoginEnabled ? "admin@hims.demo" : "name@hospital.org"}
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-slate-700">
                Password
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-500"
                  aria-hidden="true"
                />
                <input
                  id="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
                />
              </div>
            </div>

            <DemoAcknowledgement
              id="login-demo-ack"
              checked={demoAck}
              onChange={setDemoAck}
            />

            <button
              type="submit"
              disabled={loading || !demoAck}
              className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Signing in..." : "Sign In"}
            </button>

            <div className="text-right text-xs">
              <Link href="/forgot-password" className="font-medium text-teal-700 hover:underline">
                Forgot password?
              </Link>
            </div>
          </form>
        )}

        {step === "MFA_CHALLENGE" && (
          <form onSubmit={handleMfaVerify} className="space-y-4">
            <div className="flex items-start gap-2 rounded-lg bg-teal-50 p-3 text-xs text-teal-900">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {useRecovery
                  ? "Enter one of your unused single-use recovery codes."
                  : "Enter the 6-digit verification code from your authenticator app."}
              </span>
            </div>

            <div>
              <label htmlFor="mfa-code" className="mb-1.5 block text-sm font-medium text-slate-700">
                {useRecovery ? "Recovery Code" : "6-Digit Authenticator Code"}
              </label>
              <input
                id="mfa-code"
                type="text"
                inputMode={useRecovery ? "text" : "numeric"}
                autoComplete="one-time-code"
                required
                value={mfaCode}
                onChange={(e) =>
                  setMfaCode(
                    useRecovery
                      ? e.target.value.toUpperCase()
                      : e.target.value.replace(/\D/g, "").slice(0, 6)
                  )
                }
                placeholder={useRecovery ? "XXXX-XXXX-XXXX" : "123456"}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-center font-mono text-base tracking-widest text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
              />
            </div>

            <button
              type="submit"
              disabled={loading || (!useRecovery && mfaCode.length !== 6)}
              className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-teal-800 disabled:opacity-60"
            >
              {loading ? "Verifying..." : "Verify & Sign In"}
            </button>

            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setUseRecovery((v) => !v);
                  setMfaCode("");
                  setError(null);
                }}
                className="font-medium text-teal-700 hover:underline"
              >
                {useRecovery ? "Use authenticator app code" : "Use a recovery code"}
              </button>
              <button
                type="button"
                onClick={resetToPassword}
                className="text-slate-600 hover:underline"
              >
                Back to sign in
              </button>
            </div>
          </form>
        )}

        {step === "MFA_ENROLL_REQUIRED" && enrollData && (
          <form onSubmit={handleMandatoryEnrollVerify} className="space-y-4">
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
              Administrator two-factor authentication enrollment is required before accessing the
              portal.
            </div>
            <div className="flex justify-center">
              <div className="rounded-lg border border-slate-200 bg-white p-2">
                <svg
                  viewBox={`0 0 ${enrollData.qr.viewBoxSize} ${enrollData.qr.viewBoxSize}`}
                  className="h-40 w-40"
                  role="img"
                  aria-label="Mandatory TOTP setup QR code"
                >
                  <path d={enrollData.qr.path} fill="#0f172a" />
                </svg>
              </div>
            </div>
            <code className="block break-all rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-center font-mono text-xs text-slate-900 select-all">
              {enrollData.secret}
            </code>
            <div>
              <label
                htmlFor="mfa-mandatory-code"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                Enter 6-digit code to activate
              </label>
              <input
                id="mfa-mandatory-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-center font-mono text-base tracking-widest text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
              />
            </div>
            <button
              type="submit"
              disabled={loading || mfaCode.length !== 6}
              className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-teal-800 disabled:opacity-60"
            >
              {loading ? "Activating..." : "Activate MFA & Continue"}
            </button>
            <button
              type="button"
              onClick={resetToPassword}
              className="w-full text-center text-xs text-slate-600 hover:underline"
            >
              Cancel
            </button>
          </form>
        )}

        {step === "MFA_RECOVERY_SAVED" && (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>Save these single-use recovery codes now. They will not be shown again.</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {recoveryCodes.map((c) => (
                <code
                  key={c}
                  className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-center font-mono text-xs font-semibold text-slate-900"
                >
                  {c}
                </code>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                router.push(getSafePostLoginPath(nextPath));
                router.refresh();
              }}
              className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800"
            >
              I saved my recovery codes — Continue
            </button>
          </div>
        )}

        {step === "PASSWORD" && demoLoginEnabled && demoAccounts.length > 0 && (
          <div className="mt-6 border-t border-slate-200 pt-5">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
              <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <span>Synthetic Demo Accounts</span>
            </div>
            <div className="grid gap-2">
              {demoAccounts.map((acct) => (
                <button
                  key={acct.email}
                  type="button"
                  onClick={() => {
                    setEmail(acct.email);
                    setPassword(acct.password);
                    setError(null);
                  }}
                  className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs transition hover:border-teal-300 hover:bg-teal-50/50"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{acct.label}</span>
                    <span className="ml-2 text-slate-600">{acct.email}</span>
                    <p className="mt-0.5 text-[11px] text-slate-600">{acct.note}</p>
                  </div>
                  <span className="rounded bg-white px-2 py-0.5 font-medium text-teal-700 ring-1 ring-slate-200">
                    Fill
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <p className="text-center text-xs text-slate-600">
        {NON_AFFILIATION_NOTICE} Synthetic demo environment — do not enter real patient
        information, real passwords, or use for clinical decisions.
      </p>
    </div>
  );
}
