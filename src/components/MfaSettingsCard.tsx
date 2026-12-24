"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, KeyRound, ShieldAlert, ShieldCheck } from "lucide-react";

interface MfaStatusPayload {
  mfaEnabled: boolean;
  enrolledAt: string | null;
  unusedRecoveryCount: number;
  mfaGraceStartedAt: string | null;
  requiredForAdmin: boolean;
  graceExpiresAt: string | null;
  overdue: boolean;
}

interface EnrollmentPayload {
  factorId: string;
  secret: string;
  otpauthUri: string;
  qr: { viewBoxSize: number; path: string };
}

export function MfaSettingsCard() {
  const [status, setStatus] = useState<MfaStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [enrollment, setEnrollment] = useState<EnrollmentPayload | null>(null);
  const [enrollCode, setEnrollCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [disableUseRecovery, setDisableUseRecovery] = useState(false);
  const [showDisableForm, setShowDisableForm] = useState(false);

  const loadStatus = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/auth/mfa/status", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load MFA status");
      setStatus(json.data as MfaStatusPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load MFA status");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/mfa/status", { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load MFA status");
        return json.data as MfaStatusPayload;
      })
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load MFA status");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleStartEnroll() {
    setBusy(true);
    setError(null);
    setRecoveryCodes(null);
    try {
      const res = await fetch("/api/auth/mfa/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Could not start MFA enrollment");
      setEnrollment(json.data as EnrollmentPayload);
      setEnrollCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start MFA enrollment");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyEnroll(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/mfa/verify-enrollment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: enrollCode.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Verification failed");
      setRecoveryCodes((json.data?.recoveryCodes ?? []) as string[]);
      setEnrollment(null);
      setEnrollCode("");
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const payload = disableUseRecovery
        ? { password: disablePassword, recoveryCode: disableCode.trim() }
        : { password: disablePassword, code: disableCode.trim() };
      const res = await fetch("/api/auth/mfa/disable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to disable MFA");
      // Hard navigation intentionally clears client memory/caches after session revocation.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login?reauth=1");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to disable MFA");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        Loading security settings...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                status?.mfaEnabled ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
              }`}
            >
              {status?.mfaEnabled ? (
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Two-Factor Authentication (TOTP)
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Protect your account with an authenticator app (Google Authenticator, Authy,
                1Password, or any RFC 6238 TOTP app). Mandatory for Administrators and Privacy
                Officers after the enrollment grace period.
              </p>
            </div>
          </div>
          <span
            className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
              status?.mfaEnabled
                ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                : "bg-amber-50 text-amber-900 ring-1 ring-amber-200"
            }`}
          >
            {status?.mfaEnabled ? "Enabled" : "Not Enabled"}
          </span>
        </div>

        {status?.requiredForAdmin && !status.mfaEnabled && status.graceExpiresAt && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Privileged-role MFA enrollment is required by{" "}
              <strong>{new Date(status.graceExpiresAt).toLocaleString()}</strong>. Enroll now to
              prevent sign-in interruption.
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {recoveryCodes && (
          <div
            role="status"
            className="mt-5 rounded-lg border border-emerald-300 bg-emerald-50 p-4"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-950">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>MFA enabled — save your single-use recovery codes now</span>
            </div>
            <p className="mt-1 text-xs text-emerald-900">
              These codes are shown only once and cannot be retrieved again. Each code works once.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {recoveryCodes.map((code) => (
                <code
                  key={code}
                  className="rounded border border-emerald-200 bg-white px-2.5 py-1.5 text-center font-mono text-xs font-semibold text-slate-900"
                >
                  {code}
                </code>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(recoveryCodes.join("\n"))}
              className="mt-3 rounded-lg border border-emerald-700 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              Copy recovery codes
            </button>
          </div>
        )}

        {!status?.mfaEnabled && !enrollment && (
          <div className="mt-5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartEnroll()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>{busy ? "Preparing..." : "Enable Authenticator App"}</span>
            </button>
          </div>
        )}

        {enrollment && (
          <div className="mt-6 grid gap-6 border-t border-slate-200 pt-6 md:grid-cols-[200px_1fr]">
            <div className="flex flex-col items-center">
              <div className="rounded-lg border border-slate-200 bg-white p-2">
                <svg
                  viewBox={`0 0 ${enrollment.qr.viewBoxSize} ${enrollment.qr.viewBoxSize}`}
                  className="h-40 w-40"
                  role="img"
                  aria-label="TOTP authenticator setup QR code"
                >
                  <path d={enrollment.qr.path} fill="#0f172a" />
                </svg>
              </div>
              <p className="mt-2 text-center text-[11px] text-slate-500">
                Generated locally — zero external calls
              </p>
            </div>

            <form onSubmit={handleVerifyEnroll} className="space-y-4">
              <div>
                <p className="text-sm font-medium text-slate-900">
                  1. Scan the QR code or enter the setup key manually
                </p>
                <code className="mt-2 block break-all rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 select-all">
                  {enrollment.secret}
                </code>
              </div>

              <div>
                <label
                  htmlFor="mfa-enroll-code"
                  className="mb-1 block text-sm font-medium text-slate-700"
                >
                  2. Enter the 6-digit code shown in your app
                </label>
                <input
                  id="mfa-enroll-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={enrollCode}
                  onChange={(e) => setEnrollCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="123456"
                  className="w-40 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tracking-widest text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
                />
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="submit"
                  disabled={busy || enrollCode.length !== 6}
                  className="min-h-[44px] rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  {busy ? "Verifying..." : "Verify & Enable MFA"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEnrollment(null);
                    setEnrollCode("");
                  }}
                  className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        )}

        {status?.mfaEnabled && (
          <div className="mt-5 space-y-4 border-t border-slate-200 pt-5">
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div className="rounded-lg bg-slate-50 px-3 py-2.5">
                <span className="text-xs text-slate-500">Enrolled</span>
                <p className="font-medium text-slate-900">
                  {status.enrolledAt ? new Date(status.enrolledAt).toLocaleString() : "Active"}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2.5">
                <span className="text-xs text-slate-500">Unused recovery codes</span>
                <p className="font-medium text-slate-900">{status.unusedRecoveryCount} remaining</p>
              </div>
            </div>

            {!showDisableForm ? (
              <button
                type="button"
                onClick={() => setShowDisableForm(true)}
                className="min-h-[44px] rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
              >
                Disable Two-Factor Authentication
              </button>
            ) : (
              <form
                onSubmit={handleDisable}
                className="space-y-4 rounded-lg border border-red-200 bg-red-50/50 p-4"
              >
                <p className="text-sm font-medium text-red-900">
                  Confirm your current password and a live authenticator or recovery code. Disabling
                  MFA revokes all active sessions.
                </p>
                <div>
                  <label
                    htmlFor="mfa-disable-password"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    Current Password
                  </label>
                  <input
                    id="mfa-disable-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={disablePassword}
                    onChange={(e) => setDisablePassword(e.target.value)}
                    className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/20"
                  />
                </div>
                <div>
                  <label
                    htmlFor="mfa-disable-code"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    {disableUseRecovery ? "Single-use Recovery Code" : "6-digit Authenticator Code"}
                  </label>
                  <input
                    id="mfa-disable-code"
                    type="text"
                    required
                    value={disableCode}
                    onChange={(e) =>
                      setDisableCode(
                        disableUseRecovery
                          ? e.target.value.toUpperCase()
                          : e.target.value.replace(/\D/g, "").slice(0, 6)
                      )
                    }
                    placeholder={disableUseRecovery ? "XXXX-XXXX-XXXX" : "123456"}
                    className="w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/20"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setDisableUseRecovery((v) => !v);
                      setDisableCode("");
                    }}
                    className="mt-1.5 block text-xs font-medium text-teal-700 hover:underline"
                  >
                    {disableUseRecovery
                      ? "Use 6-digit authenticator code instead"
                      : "Use a single-use recovery code instead"}
                  </button>
                </div>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[44px] rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
                  >
                    {busy ? "Disabling..." : "Confirm Disable MFA"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDisableForm(false);
                      setDisablePassword("");
                      setDisableCode("");
                    }}
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
