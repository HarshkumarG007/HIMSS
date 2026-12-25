"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { RedeemedSharedRecord } from "@/services/shared-record-redeem-service";

/**
 * Client-side shared health record viewer.
 * Never puts the share token into the URL, localStorage, sessionStorage, or analytics.
 */
export function SharedRecordRedeemClient() {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RedeemedSharedRecord | null>(null);

  useEffect(() => {
    return () => {
      setToken("");
      setResult(null);
    };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    const trimmed = token.trim();
    if (!trimmed) {
      setError("Enter the one-time share token provided by the hospital.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/public/shared-records/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        referrerPolicy: "no-referrer",
        body: JSON.stringify({ token: trimmed }),
      });
      const json = (await res.json().catch(() => null)) as
        | { data?: RedeemedSharedRecord; error?: { message?: string } }
        | null;
      if (!res.ok || !json?.data) {
        setError(json?.error?.message ?? "Share grant is invalid, expired, or revoked.");
        return;
      }
      setToken("");
      setResult(json.data);
    } catch {
      setError("Unable to reach the server. Please check connectivity and try again.");
    } finally {
      setBusy(false);
    }
  }

  function handleClear() {
    setToken("");
    setError(null);
    setResult(null);
  }

  return (
    <div className="space-y-6">
      <div
        role="note"
        className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950"
      >
        <p className="font-bold uppercase tracking-wide">
          DEMO PROTOTYPE — Synthetic Data Only · Not For Clinical Decisions
        </p>
        <p className="mt-1">
          Tokens are sent strictly in an encrypted request body (never in URLs or browser storage).
          Mental-health psychotherapy records are permanently excluded under MHCA 2017 isolation.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <label htmlFor="share-grant-token" className="block text-sm font-medium text-slate-900">
          One-time Share Grant Token
        </label>
        <input
          id="share-grant-token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="shg_..."
          className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-200"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {busy ? "Verifying..." : "View Shared Record"}
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Clear
          </button>
        </div>
        {error && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
            {error}
          </p>
        )}
      </form>

      {result && (
        <section aria-label="Shared Record Summary" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <header className="border-b border-slate-200 pb-3">
            <p className="text-xs font-semibold uppercase text-teal-700">
              {result.facility.name} ({result.facility.code}) · {result.recipientKind}
            </p>
            <h2 className="text-lg font-bold text-slate-900">
              Grant {result.grantRef} — Read-Only View
            </h2>
            <p className="text-xs text-slate-600">
              Expires: {new Date(result.expiresAt).toLocaleString()} · Allowed scopes:{" "}
              {result.allowedScopes.join(", ") || "None"} · Mental-health notes excluded: YES
            </p>
          </header>

          {result.records.demographics && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Demographics</h3>
              <p className="text-sm text-slate-700">
                {result.records.demographics.fullName} ({result.records.demographics.uhid}) ·{" "}
                {result.records.demographics.ageYears}y · {result.records.demographics.gender}
              </p>
            </div>
          )}

          {result.records.allergies && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Active Allergies</h3>
              {result.records.allergies.length === 0 ? (
                <p className="text-xs text-slate-500">None recorded.</p>
              ) : (
                <ul className="mt-1 list-disc pl-5 text-sm text-slate-700">
                  {result.records.allergies.map((a, idx) => (
                    <li key={idx}>
                      <strong>{a.substance}</strong> ({a.severity}) — {a.reaction}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {result.records.prescriptions && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Prescriptions</h3>
              {result.records.prescriptions.length === 0 ? (
                <p className="text-xs text-slate-500">None available in scope.</p>
              ) : (
                <ul className="mt-1 list-disc pl-5 text-sm text-slate-700">
                  {result.records.prescriptions.map((p, idx) => (
                    <li key={idx}>
                      <strong>{p.medicineName}</strong> · {p.dosage} · {p.frequency} · {p.duration}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {result.records.labReports && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Laboratory Reports</h3>
              {result.records.labReports.length === 0 ? (
                <p className="text-xs text-slate-500">No resulted reports.</p>
              ) : (
                <ul className="mt-1 list-disc pl-5 text-sm text-slate-700">
                  {result.records.labReports.map((l, idx) => (
                    <li key={idx}>
                      <span className="font-mono text-xs">{l.accessionNumber}</span> — {l.testName}:{" "}
                      {l.latestValue ?? "—"} {l.latestUnit ?? ""} ({l.interpretation ?? l.status})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {result.records.vitals && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Vitals</h3>
              {result.records.vitals.length === 0 ? (
                <p className="text-xs text-slate-500">No vitals recorded.</p>
              ) : (
                <ul className="mt-1 list-disc pl-5 text-xs text-slate-700">
                  {result.records.vitals.map((v, idx) => (
                    <li key={idx}>
                      {new Date(v.recordedAt).toLocaleString()} · BP {v.systolicMmHg ?? "—"}/{v.diastolicMmHg ?? "—"} mm[Hg] · HR {v.heartRateBpm ?? "—"} · SpO2 {v.spo2Pct ?? "—"}% ({v.criticalFlag})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {result.records.dischargeSummaries && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Discharge Summaries</h3>
              {result.records.dischargeSummaries.length === 0 ? (
                <p className="text-xs text-slate-500">None recorded.</p>
              ) : (
                <ul className="mt-1 space-y-2 text-sm text-slate-700">
                  {result.records.dischargeSummaries.map((d, idx) => (
                    <li key={idx} className="rounded border border-slate-200 p-2">
                      <p className="font-medium">{d.diagnosis}</p>
                      <p className="text-xs text-slate-600">{d.advice}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {result.records.appointments && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Appointments</h3>
              <ul className="mt-1 list-disc pl-5 text-xs text-slate-700">
                {result.records.appointments.map((a, idx) => (
                  <li key={idx}>
                    {new Date(a.scheduledAt).toLocaleString()} · {a.department} · {a.doctorName} ({a.status})
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result.records.immunizations && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Immunizations</h3>
              <ul className="mt-1 list-disc pl-5 text-xs text-slate-700">
                {result.records.immunizations.map((i, idx) => (
                  <li key={idx}>
                    {i.vaccineName} (Dose {i.doseNumber}) — {new Date(i.administeredAt).toLocaleDateString()}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="border-t border-slate-200 pt-3 text-[11px] text-slate-500">
            {result.disclaimer}
          </p>
        </section>
      )}
    </div>
  );
}
