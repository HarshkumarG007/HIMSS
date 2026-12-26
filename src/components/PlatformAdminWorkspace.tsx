"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertOctagon,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";

interface PlatformPrincipalView {
  id: string;
  email: string;
  displayName: string;
  role: "PLATFORM_OWNER" | "PLATFORM_SECURITY_APPROVER";
  mfaEnrolled: boolean;
  passkeyCount: number;
  stepUpVerifiedAt: string | null;
  expiresAt: string;
  clinicalDataAccess: false;
}

interface PlatformFeatureView {
  featureKey: string;
  code: string;
  title: string;
  domain: string;
  riskTier: "CRITICAL" | "HIGH" | "MEDIUM";
  clinicalValidationRequired: boolean;
  regulatoryGateRequired: boolean;
  requiredGates: readonly string[];
  version: number;
  releaseGateApproved: boolean;
  devEnabled: boolean;
  demoEnabled: boolean;
  pilotEnabled: boolean;
  prodEnabled: boolean;
  killSwitchActive: boolean;
  clinicalApprovalRef: string | null;
  regulatoryApprovalRef: string | null;
}

interface PlatformOverview {
  principal: PlatformPrincipalView;
  lockdown: { active: boolean; reason: string | null; activatedAt: string | null; version: number };
  features: PlatformFeatureView[];
  approvals: Array<{
    id: string;
    actionType: string;
    targetFeatureKey: string | null;
    reason: string;
    status: string;
    requester: { id: string; displayName: string; role: string };
    approver: { id: string; displayName: string; role: string } | null;
    expiresAt: string;
  }>;
  auditEvents: Array<{
    id: string;
    seq: string;
    action: string;
    targetType: string;
    targetId: string | null;
    outcome: string;
    reason: string | null;
    recordHash: string;
    createdAt: string;
  }>;
  sessions: Array<{
    id: string;
    deviceLabel: string;
    stepUpVerifiedAt: string | null;
    expiresAt: string;
    createdAt: string;
    current: boolean;
  }>;
}

export function PlatformAdminWorkspace() {
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [stepUpCode, setStepUpCode] = useState("");
  const [reason, setReason] = useState("Controlled governance review action");
  const [reqActionType, setReqActionType] = useState<
    | "RELEASE_GLOBAL_LOCKDOWN"
    | "ASSIGN_CLINICAL_APPROVAL_REF"
    | "ASSIGN_REGULATORY_APPROVAL_REF"
    | "RELEASE_GATE_ENABLE_PROD"
  >("ASSIGN_CLINICAL_APPROVAL_REF");
  const [reqFeatureKey, setReqFeatureKey] = useState("digital_nursing_emar");
  const [reqApprovalRef, setReqApprovalRef] = useState("");
  const [reqAllowedOrgs, setReqAllowedOrgs] = useState("");
  const [reqAllowedRoles, setReqAllowedRoles] = useState("DOCTOR,NURSE");
  const [reqExpiryDays, setReqExpiryDays] = useState("30");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/platform/overview", { cache: "no-store" });
      if (res.status === 401) {
        setOverview(null);
        return;
      }
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message ?? "Failed to load platform control plane.");
        return;
      }
      setOverview(json.data as PlatformOverview);
    } catch {
      setError("Platform control plane unreachable.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/platform/overview", { cache: "no-store" })
      .then(async (res) => {
        if (!active) return;
        if (res.status === 401) {
          setOverview(null);
          return;
        }
        const json = await res.json();
        if (res.ok) setOverview(json.data as PlatformOverview);
      })
      .catch(() => {
        if (active) setError("Platform control plane unreachable.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await fetch("/api/platform/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Sign-in denied.");
      return;
    }
    setChallengeToken(json.data.challengeToken as string);
    setPassword("");
    setNotice("Password verified. Enter TOTP or single-use recovery code to complete sign-in.");
  }

  async function handleMfaVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!challengeToken) return;
    setError(null);
    setNotice(null);
    const payload = recoveryCode.trim()
      ? { challengeToken, recoveryCode: recoveryCode.trim(), deviceLabel: "Platform Console" }
      : { challengeToken, totpCode: mfaCode.trim(), deviceLabel: "Platform Console" };
    const res = await fetch("/api/platform/auth/mfa/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "MFA verification failed.");
      return;
    }
    setChallengeToken(null);
    setMfaCode("");
    setRecoveryCode("");
    setNotice(
      json?.data?.usedRecoveryCode
        ? "Signed in via single-use recovery code. Prior sessions revoked; verify live TOTP step-up before privileged changes."
        : "Platform owner session established (30-minute max TTL)."
    );
    await loadOverview();
  }

  async function requestLockdownReleaseApproval() {
    setError(null);
    setNotice(null);
    const res = await fetch("/api/platform/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actionType: "RELEASE_GLOBAL_LOCKDOWN",
        payloadJson: {},
        reason,
        expiresInHours: 12,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to create approval request.");
      return;
    }
    setNotice("Created dual-approval request to lift global lockdown (awaits PLATFORM_SECURITY_APPROVER).");
    await loadOverview();
  }

  async function decideApproval(id: string, decision: "APPROVED" | "REJECTED") {
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/platform/approvals/${id}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, decisionNote: reason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Approval decision denied.");
      return;
    }
    setNotice(`Approval request marked ${decision}.`);
    await loadOverview();
  }

  async function executeApproval(id: string) {
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/platform/approvals/${id}/execute`, {
      method: "POST",
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Approval execution denied.");
      return;
    }
    setNotice(`Executed dual-approved action (${json?.data?.actionType ?? "OK"}).`);
    await loadOverview();
  }

  async function handleStepUp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await fetch("/api/platform/auth/step-up", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ totpCode: stepUpCode.trim() }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Step-up verification failed.");
      return;
    }
    setStepUpCode("");
    setNotice("Step-up MFA refreshed (valid 10 minutes).");
    await loadOverview();
  }

  async function toggleFeature(feature: PlatformFeatureView, patch: Record<string, boolean>) {
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/platform/features/${feature.featureKey}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: feature.version, ...patch, reason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Policy update denied.");
      return;
    }
    setNotice(`Updated governance policy for ${feature.code}.`);
    await loadOverview();
  }

  async function triggerLockdown(active: boolean) {
    setError(null);
    setNotice(null);
    const res = await fetch("/api/platform/lockdown", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active, reason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Lockdown action denied.");
      return;
    }
    setNotice(active ? "Emergency global lockdown ACTIVATED." : "Global lockdown released.");
    await loadOverview();
  }

  async function revokeSession(id: string) {
    setError(null);
    const res = await fetch(`/api/platform/sessions/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setError(json?.error?.message ?? "Failed to revoke session.");
      return;
    }
    setNotice("Session revoked.");
    await loadOverview();
  }

  async function submitDualApprovalRequest(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    let body: Record<string, unknown>;
    if (reqActionType === "RELEASE_GLOBAL_LOCKDOWN") {
      body = { actionType: reqActionType, payloadJson: {}, reason, expiresInHours: 24 };
    } else if (
      reqActionType === "ASSIGN_CLINICAL_APPROVAL_REF" ||
      reqActionType === "ASSIGN_REGULATORY_APPROVAL_REF"
    ) {
      body = {
        actionType: reqActionType,
        targetFeatureKey: reqFeatureKey,
        payloadJson: { approvalRef: reqApprovalRef.trim() },
        reason,
        expiresInHours: 24,
      };
    } else {
      const days = Math.max(1, Math.min(90, Number(reqExpiryDays) || 30));
      const allowedOrgIds = reqAllowedOrgs
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const allowedRoles = reqAllowedRoles
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      body = {
        actionType: reqActionType,
        targetFeatureKey: reqFeatureKey,
        payloadJson: {
          reviewExpiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
          allowedOrgIds,
          allowedRoles,
        },
        reason,
        expiresInHours: 24,
      };
    }
    const res = await fetch("/api/platform/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to create dual-approval request.");
      return;
    }
    setNotice(`Dual-approval request created (${reqActionType}) — awaiting PLATFORM_SECURITY_APPROVER.`);
    setReqApprovalRef("");
    await loadOverview();
  }

  async function handlePasskeySignIn() {
    setError(null);
    setNotice(null);
    if (!email.trim()) {
      setError("Enter your platform principal email before using a passkey.");
      return;
    }
    if (typeof window === "undefined" || !window.PublicKeyCredential || !navigator.credentials) {
      setError("WebAuthn passkeys are not supported in this browser.");
      return;
    }
    const b64UrlToBytes = (str: string) => {
      const pad = "=".repeat((4 - (str.length % 4)) % 4);
      const bin = atob((str + pad).replace(/-/g, "+").replace(/_/g, "/"));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return bytes;
    };
    const bytesToB64Url = (buf: ArrayBuffer) => {
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    };
    try {
      const chalRes = await fetch("/api/platform/auth/passkey/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const chalJson = await chalRes.json();
      if (!chalRes.ok || !chalJson?.data?.options?.challenge) {
        setError(chalJson?.error?.message ?? "Unable to start passkey authentication.");
        return;
      }
      const opts = chalJson.data.options;
      const credential = (await navigator.credentials.get({
        publicKey: {
          challenge: b64UrlToBytes(opts.challenge),
          rpId: opts.rpId,
          timeout: opts.timeout,
          userVerification: opts.userVerification,
          allowCredentials: (opts.allowCredentials ?? []).map((c: { id: string }) => ({
            id: b64UrlToBytes(c.id),
            type: "public-key" as const,
          })),
        },
      })) as PublicKeyCredential | null;
      if (!credential) {
        setError("Passkey assertion cancelled.");
        return;
      }
      const resp = credential.response as AuthenticatorAssertionResponse;
      const verifyRes = await fetch("/api/platform/auth/passkey/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          credentialId: credential.id,
          clientDataJSONB64Url: bytesToB64Url(resp.clientDataJSON),
          authenticatorDataB64Url: bytesToB64Url(resp.authenticatorData),
          signatureB64Url: bytesToB64Url(resp.signature),
          deviceLabel: "WebAuthn Passkey Console",
        }),
      });
      const verifyJson = await verifyRes.json();
      if (!verifyRes.ok) {
        setError(verifyJson?.error?.message ?? "Passkey verification failed.");
        return;
      }
      setNotice("Platform owner passkey session established (30-minute max TTL).");
      await loadOverview();
    } catch {
      setError("Passkey authentication was cancelled or unavailable.");
    }
  }

  async function logout() {
    await fetch("/api/platform/auth/logout", { method: "POST" });
    setOverview(null);
    setChallengeToken(null);
    setNotice("Signed out of Platform Control Plane.");
  }

  if (loading && !overview) {
    return (
      <div className="mx-auto max-w-4xl p-6 text-sm text-slate-600">
        Checking isolated platform-owner session…
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="mx-auto max-w-lg space-y-5 p-4 sm:p-8">
        <div className="rounded-xl border border-slate-800 bg-slate-950 p-6 text-slate-100 shadow-lg">
          <div className="mb-3 flex items-center gap-2 text-teal-400">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            <span className="text-xs font-bold uppercase tracking-wider">
              Zero-Trust Control Plane · Non-Clinical
            </span>
          </div>
          <h1 className="text-xl font-bold">HospitalOS — Platform Owner Sign-In</h1>
          <p className="mt-1 text-xs text-slate-400">
            Hospital <code>ADMIN</code> accounts cannot sign in here. Platform ownership grants{" "}
            <strong>zero patient-chart access</strong> and cannot override clinical or regulatory
            release holds.
          </p>

          {error && (
            <div role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-950/60 p-3 text-xs text-red-200">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="mt-4 rounded-lg border border-emerald-500/40 bg-emerald-950/60 p-3 text-xs text-emerald-200">
              {notice}
            </div>
          )}

          {!challengeToken ? (
            <form onSubmit={(e) => void handleLogin(e)} className="mt-5 space-y-3">
              <div>
                <label className="mb-1 block text-xs text-slate-300" htmlFor="plat-email">
                  Platform Principal Email
                </label>
                <input
                  id="plat-email"
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full min-w-0 rounded border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300" htmlFor="plat-pass">
                  Password
                </label>
                <input
                  id="plat-pass"
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full min-w-0 rounded border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                />
              </div>
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-500"
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                Continue to Mandatory MFA
              </button>
              <button
                type="button"
                onClick={() => void handlePasskeySignIn()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-600 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-slate-800"
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                Sign in with Enrolled Passkey (WebAuthn)
              </button>
              <p className="pt-1 text-[11px] text-slate-400">
                Trusted-device binding, optional CIDR IP allowlisting, and out-of-band recovery
                approval are staged for <strong>TASK 002.2 (Not Active)</strong>.
              </p>
            </form>
          ) : (
            <form onSubmit={(e) => void handleMfaVerify(e)} className="mt-5 space-y-3">
              <div>
                <label className="mb-1 block text-xs text-slate-300" htmlFor="plat-totp">
                  6-Digit TOTP Code
                </label>
                <input
                  id="plat-totp"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="123456"
                  className="w-full min-w-0 rounded border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300" htmlFor="plat-rec">
                  Or Single-Use Recovery Code
                </label>
                <input
                  id="plat-rec"
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value)}
                  placeholder="Optional if using TOTP"
                  className="w-full min-w-0 rounded border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                />
              </div>
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-500"
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                Verify MFA &amp; Open Control Plane
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950 p-5 text-slate-100">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-teal-400">
            HospitalOS Platform Owner Command Center · Non-Clinical Control Plane
          </p>
          <h1 className="text-xl font-bold">{overview.principal.displayName} ({overview.principal.role})</h1>
          <p className="text-xs text-slate-400">
            Clinical Data Access: <strong>DENIED BY ARCHITECTURE</strong> · Passkeys:{" "}
            {overview.principal.passkeyCount} · MFA:{" "}
            {overview.principal.mfaEnrolled ? "Enrolled" : "Missing"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {overview.principal.role === "PLATFORM_OWNER" && (
            <Link
              href="/platform-admin/showcase"
              className="inline-flex items-center gap-1 rounded border border-teal-500/60 bg-teal-900/50 px-3 py-1.5 text-xs font-medium text-teal-100 hover:bg-teal-800/70"
            >
              Pitch Showcase (GAP-01..08)
            </Link>
          )}
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1 rounded border border-slate-700 px-3 py-1.5 text-xs hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1 rounded border border-red-500/40 px-3 py-1.5 text-xs text-red-200 hover:bg-red-950/60"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </header>

      {overview.lockdown.active && (
        <div role="alert" className="rounded-xl border-2 border-red-600 bg-red-50 p-4 text-sm font-semibold text-red-950">
          <AlertOctagon className="mr-2 inline h-4 w-4" aria-hidden="true" />
          GLOBAL EMERGENCY LOCKDOWN ACTIVE — {overview.lockdown.reason ?? "All governed features suspended."}
          {" "}Releasing requires dual approval (`PLATFORM_SECURITY_APPROVER`).
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      <section className="grid gap-4 md:grid-cols-2">
        <form onSubmit={(e) => void handleStepUp(e)} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-bold text-slate-900">Step-Up MFA &amp; Audit Justification</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Required within last 10 minutes before modifying feature gates, kill switches, or lockdown.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              id="plat-step-up-totp"
              name="stepUpCode"
              aria-label="Step-up 6-digit TOTP code"
              value={stepUpCode}
              onChange={(e) => setStepUpCode(e.target.value)}
              placeholder="6-digit TOTP"
              maxLength={6}
              className="w-full min-w-0 rounded border border-slate-300 px-3 py-1.5 text-xs sm:w-32"
            />
            <button type="submit" className="rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
              Refresh Step-Up
            </button>
          </div>
          <input
            id="plat-change-reason"
            name="reason"
            aria-label="Mandatory change justification"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Mandatory change justification (>=5 chars)"
            className="mt-2 w-full min-w-0 rounded border border-slate-300 px-3 py-1.5 text-xs"
          />
        </form>

        <div className="rounded-xl border border-red-200 bg-red-50/60 p-4 shadow-sm">
          <h2 className="text-sm font-bold text-red-950">Emergency Global Lockdown &amp; Release Holds</h2>
          <p className="mt-0.5 text-xs text-red-900">
            Immediately suspends all 17 innovation areas across every tenant. Release requires dual approval.
            <strong> RB-01–RB-10 cannot be overridden here.</strong>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void triggerLockdown(true)}
              className="inline-flex items-center gap-1 rounded bg-red-700 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
              Activate Global Lockdown
            </button>
            {overview.lockdown.active && overview.principal.role === "PLATFORM_OWNER" && (
              <button
                type="button"
                onClick={() => void requestLockdownReleaseApproval()}
                className="inline-flex items-center gap-1 rounded border border-red-400 bg-white px-3 py-1.5 text-xs font-semibold text-red-900"
              >
                Request Release Approval
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-base font-bold text-slate-900">
          All 17 Innovation Areas — Zero-Trust Feature Governance Matrix
        </h2>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 uppercase text-slate-600">
              <tr>
                <th className="py-2 pr-3">Code</th>
                <th className="pr-3">Area</th>
                <th className="pr-3">Risk</th>
                <th className="pr-3">Dev</th>
                <th className="pr-3">Demo</th>
                <th className="pr-3">Pilot</th>
                <th className="pr-3">Prod Gate</th>
                <th>Kill Switch</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.features.map((f) => (
                <tr key={f.featureKey}>
                  <td className="py-2 pr-3 font-mono font-bold">{f.code}</td>
                  <td className="pr-3">
                    <div className="font-medium text-slate-900">{f.title}</div>
                    <div className="text-[11px] text-slate-500">Gates: {f.requiredGates.join(", ")}</div>
                  </td>
                  <td className="pr-3 font-semibold">{f.riskTier}</td>
                  <td className="pr-3">
                    <button
                      type="button"
                      onClick={() => void toggleFeature(f, { devEnabled: !f.devEnabled })}
                      className={`rounded px-2 py-1 font-semibold ${
                        f.devEnabled ? "bg-emerald-100 text-emerald-900" : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {f.devEnabled ? "ON" : "OFF"}
                    </button>
                  </td>
                  <td className="pr-3">
                    <button
                      type="button"
                      onClick={() => void toggleFeature(f, { demoEnabled: !f.demoEnabled })}
                      className={`rounded px-2 py-1 font-semibold ${
                        f.demoEnabled ? "bg-amber-100 text-amber-900" : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {f.demoEnabled ? "ON" : "OFF"}
                    </button>
                  </td>
                  <td className="pr-3">
                    <span className="rounded bg-slate-100 px-2 py-1 text-slate-700">
                      {f.pilotEnabled ? "ON" : "LOCKED"}
                    </span>
                  </td>
                  <td className="pr-3">
                    <span className="rounded bg-red-100 px-2 py-1 font-semibold text-red-900">
                      {f.releaseGateApproved && f.prodEnabled ? "APPROVED" : "HARD HOLD"}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() => void toggleFeature(f, { killSwitchActive: !f.killSwitchActive })}
                      className={`rounded px-2 py-1 font-semibold ${
                        f.killSwitchActive ? "bg-red-700 text-white" : "border border-slate-300 text-slate-700"
                      }`}
                    >
                      {f.killSwitchActive ? "KILLED" : "Kill"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-2 text-sm font-bold text-slate-900">
            Dual-Approval Queue (Requester ≠ Approver Enforced in PostgreSQL)
          </h2>
          {overview.principal.role === "PLATFORM_OWNER" && (
            <form
              onSubmit={(e) => void submitDualApprovalRequest(e)}
              className="mb-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
            >
              <p className="font-semibold text-slate-800">
                Request Privileged Change (Requires Independent PLATFORM_SECURITY_APPROVER)
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  id="plat-approval-action-type"
                  name="actionType"
                  value={reqActionType}
                  onChange={(e) =>
                    setReqActionType(
                      e.target.value as
                        | "RELEASE_GLOBAL_LOCKDOWN"
                        | "ASSIGN_CLINICAL_APPROVAL_REF"
                        | "ASSIGN_REGULATORY_APPROVAL_REF"
                        | "RELEASE_GATE_ENABLE_PROD"
                    )
                  }
                  aria-label="Approval action type"
                  className="rounded border border-slate-300 bg-white px-2 py-1.5"
                >
                  <option value="ASSIGN_CLINICAL_APPROVAL_REF">ASSIGN_CLINICAL_APPROVAL_REF</option>
                  <option value="ASSIGN_REGULATORY_APPROVAL_REF">ASSIGN_REGULATORY_APPROVAL_REF</option>
                  <option value="RELEASE_GATE_ENABLE_PROD">RELEASE_GATE_ENABLE_PROD</option>
                  <option value="RELEASE_GLOBAL_LOCKDOWN">RELEASE_GLOBAL_LOCKDOWN</option>
                </select>
                {reqActionType !== "RELEASE_GLOBAL_LOCKDOWN" && (
                  <select
                    id="plat-approval-feature-key"
                    name="targetFeatureKey"
                    value={reqFeatureKey}
                    onChange={(e) => setReqFeatureKey(e.target.value)}
                    aria-label="Target feature key"
                    className="rounded border border-slate-300 bg-white px-2 py-1.5"
                  >
                    {overview.features.map((feat) => (
                      <option key={feat.featureKey} value={feat.featureKey}>
                        {feat.featureKey}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {(reqActionType === "ASSIGN_CLINICAL_APPROVAL_REF" ||
                reqActionType === "ASSIGN_REGULATORY_APPROVAL_REF") && (
                <input
                  id="plat-approval-ref"
                  name="approvalRef"
                  aria-label="Signed external approval reference"
                  required
                  minLength={5}
                  value={reqApprovalRef}
                  onChange={(e) => setReqApprovalRef(e.target.value)}
                  placeholder="Signed external approval ref (e.g. CH-SIGN-2026-001)"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                />
              )}
              {reqActionType === "RELEASE_GATE_ENABLE_PROD" && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <input
                    id="plat-approval-allowed-orgs"
                    name="allowedOrgIds"
                    aria-label="Allowed organization IDs"
                    required
                    value={reqAllowedOrgs}
                    onChange={(e) => setReqAllowedOrgs(e.target.value)}
                    placeholder="Allowed orgIds (comma-sep)"
                    className="rounded border border-slate-300 bg-white px-2 py-1.5"
                  />
                  <input
                    id="plat-approval-allowed-roles"
                    name="allowedRoles"
                    aria-label="Allowed roles"
                    required
                    value={reqAllowedRoles}
                    onChange={(e) => setReqAllowedRoles(e.target.value)}
                    placeholder="Roles (e.g. DOCTOR,NURSE)"
                    className="rounded border border-slate-300 bg-white px-2 py-1.5"
                  />
                  <input
                    id="plat-approval-expiry-days"
                    name="reviewDays"
                    aria-label="Review expiry days"
                    required
                    type="number"
                    min={1}
                    max={90}
                    value={reqExpiryDays}
                    onChange={(e) => setReqExpiryDays(e.target.value)}
                    placeholder="Review days (1-90)"
                    className="rounded border border-slate-300 bg-white px-2 py-1.5"
                  />
                </div>
              )}
              <button
                type="submit"
                className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
              >
                Submit Dual-Approval Request
              </button>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-1.5 pr-2">Action</th>
                  <th className="pr-2">Target</th>
                  <th className="pr-2">Status</th>
                  <th className="pr-2">Requester</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.approvals.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-3 text-slate-500">
                      No pending privileged change requests.
                    </td>
                  </tr>
                ) : (
                  overview.approvals.map((a) => (
                    <tr key={a.id}>
                      <td className="py-1.5 pr-2 font-mono">{a.actionType}</td>
                      <td className="pr-2">{a.targetFeatureKey ?? "GLOBAL"}</td>
                      <td className="pr-2 font-semibold">{a.status}</td>
                      <td className="pr-2">{a.requester.displayName}</td>
                      <td className="whitespace-nowrap py-1">
                        {a.status === "PENDING" &&
                          overview.principal.role === "PLATFORM_SECURITY_APPROVER" &&
                          a.requester.id !== overview.principal.id && (
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => void decideApproval(a.id, "APPROVED")}
                                className="rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-semibold text-white"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => void decideApproval(a.id, "REJECTED")}
                                className="rounded border border-red-300 px-2 py-0.5 text-[11px] text-red-700"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        {a.status === "APPROVED" &&
                          overview.principal.role === "PLATFORM_OWNER" && (
                            <button
                              type="button"
                              onClick={() => void executeApproval(a.id)}
                              className="rounded bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white"
                            >
                              Execute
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

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-2 text-sm font-bold text-slate-900">Active Short-Lived Sessions (30m Max)</h2>
          <ul className="space-y-2 text-xs">
            {overview.sessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2">
                <div>
                  <span className="font-semibold">{s.deviceLabel}</span>
                  {s.current && <span className="ml-1.5 rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-bold text-teal-900">CURRENT</span>}
                  <div className="text-[11px] text-slate-500">Expires: {new Date(s.expiresAt).toLocaleString()}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void revokeSession(s.id)}
                  className="rounded border border-red-300 px-2 py-1 text-red-700"
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-2 text-sm font-bold text-slate-900">
          Immutable Privileged Audit Trail (Append-Only SHA-256 Chain)
        </h2>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-1.5 pr-2">Seq</th>
                <th className="pr-2">Action</th>
                <th className="pr-2">Target</th>
                <th className="pr-2">Outcome</th>
                <th>Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.auditEvents.map((e) => (
                <tr key={e.id}>
                  <td className="py-1.5 pr-2 font-mono">{e.seq}</td>
                  <td className="pr-2 font-mono">{e.action}</td>
                  <td className="pr-2">{e.targetId ?? e.targetType}</td>
                  <td className="pr-2 font-semibold">{e.outcome}</td>
                  <td className="font-mono text-[10px] text-slate-500">{e.recordHash.slice(0, 16)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
