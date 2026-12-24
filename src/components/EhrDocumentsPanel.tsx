"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { useDashboardUser } from "./DashboardAuthProvider";

interface ConditionRow {
  id: string;
  codeSystem: string;
  code: string | null;
  displayName: string;
  status: string;
  severity: string | null;
}

interface ActiveMedRow {
  id: string;
  medicationName: string;
  dosage: string;
  frequency: string;
  source: string;
  status: string;
  stopReason: string | null;
}

interface DocumentRow {
  id: string;
  category: string;
  title: string;
  version: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256Hex: string;
  storageDriver: string;
  expiresAt: string | null;
}

export function EhrDocumentsPanel({ patientId }: { patientId: string }) {
  const { role } = useDashboardUser();
  const canRead = role === "ADMIN" || role === "DOCTOR";
  const [conditions, setConditions] = useState<ConditionRow[]>([]);
  const [medications, setMedications] = useState<ActiveMedRow[]>([]);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Condition quick-add
  const [condName, setCondName] = useState("");
  const [condSys, setCondSys] = useState<"FREE_TEXT" | "ICD_11" | "ICD_10" | "SNOMED_CT">("FREE_TEXT");
  const [condCode, setCondCode] = useState("");

  // Medication quick-add
  const [medName, setMedName] = useState("");
  const [medDose, setMedDose] = useState("");
  const [medFreq, setMedFreq] = useState("");

  useEffect(() => {
    if (!canRead) return;
    let active = true;
    void Promise.all([
      apiFetch<{ conditions: ConditionRow[] }>(`/api/patients/${encodeURIComponent(patientId)}/conditions`),
      apiFetch<{ medications: ActiveMedRow[] }>(`/api/patients/${encodeURIComponent(patientId)}/medications`),
      apiFetch<{ documents: DocumentRow[] }>(`/api/patients/${encodeURIComponent(patientId)}/documents`),
    ])
      .then(([c, m, d]) => {
        if (!active) return;
        setConditions(c.conditions);
        setMedications(m.medications);
        setDocuments(d.documents);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load EHR records");
      });
    return () => {
      active = false;
    };
  }, [canRead, patientId, refreshTick]);

  if (!canRead) return null;

  async function addCondition(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/patients/${encodeURIComponent(patientId)}/conditions`, {
        method: "POST",
        body: JSON.stringify({
          displayName: condName.trim(),
          codeSystem: condSys,
          code: condSys === "FREE_TEXT" ? null : condCode.trim(),
        }),
      });
      setCondName("");
      setCondCode("");
      setRefreshTick((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add condition");
    }
  }

  async function addMedication(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/patients/${encodeURIComponent(patientId)}/medications`, {
        method: "POST",
        body: JSON.stringify({
          medicationName: medName.trim(),
          dosage: medDose.trim(),
          frequency: medFreq.trim(),
          source: "PATIENT_REPORTED",
        }),
      });
      setMedName("");
      setMedDose("");
      setMedFreq("");
      setRefreshTick((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add active medication");
    }
  }

  return (
    <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div>
        <h2 className="text-base font-semibold text-slate-900">
          Structured EHR: Chronic Conditions, Active Medications &amp; Documents
        </h2>
        <p className="mt-0.5 text-xs text-slate-600">
          Private document registry is append-only (mental-health psychotherapy notes remain strictly isolated in /hic/mental-health).
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-slate-200 p-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Chronic Conditions ({conditions.length})
          </h3>
          <ul className="space-y-1.5 text-xs">
            {conditions.length === 0 ? (
              <li className="text-slate-500">No structured conditions recorded yet.</li>
            ) : (
              conditions.map((c) => (
                <li key={c.id} className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5">
                  <span className="font-medium text-slate-900">
                    {c.displayName}
                    {c.code ? ` (${c.codeSystem}: ${c.code})` : ""}
                  </span>
                  <span className="font-mono text-[11px] text-slate-600">{c.status}</span>
                </li>
              ))
            )}
          </ul>
          <form onSubmit={(e) => void addCondition(e)} className="grid gap-2 sm:grid-cols-3">
            <input
              aria-label="Condition display name"
              required
              minLength={2}
              value={condName}
              onChange={(e) => setCondName(e.target.value)}
              placeholder="e.g. Type 2 Diabetes"
              className="rounded border border-slate-300 px-2 py-1 text-xs sm:col-span-2"
            />
            <select
              aria-label="Condition code system"
              value={condSys}
              onChange={(e) => setCondSys(e.target.value as typeof condSys)}
              className="rounded border border-slate-300 px-2 py-1 text-xs"
            >
              <option value="FREE_TEXT">FREE_TEXT</option>
              <option value="ICD_11">ICD_11</option>
              <option value="ICD_10">ICD_10</option>
              <option value="SNOMED_CT">SNOMED_CT</option>
            </select>
            {condSys !== "FREE_TEXT" && (
              <input
                aria-label="Condition code"
                required
                value={condCode}
                onChange={(e) => setCondCode(e.target.value)}
                placeholder="Code e.g. 5A11"
                className="rounded border border-slate-300 px-2 py-1 text-xs sm:col-span-2"
              />
            )}
            <button
              type="submit"
              className="rounded bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-800"
            >
              Add Condition
            </button>
          </form>
        </div>

        <div className="space-y-3 rounded-lg border border-slate-200 p-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Active Medications ({medications.length})
          </h3>
          <ul className="space-y-1.5 text-xs">
            {medications.length === 0 ? (
              <li className="text-slate-500">No reconciled medications recorded yet.</li>
            ) : (
              medications.map((m) => (
                <li key={m.id} className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5">
                  <span className="font-medium text-slate-900">
                    {m.medicationName} — {m.dosage}, {m.frequency}
                  </span>
                  <span className="font-mono text-[11px] text-slate-600">{m.status}</span>
                </li>
              ))
            )}
          </ul>
          <form onSubmit={(e) => void addMedication(e)} className="grid gap-2 sm:grid-cols-3">
            <input
              aria-label="Medication name"
              required
              minLength={2}
              value={medName}
              onChange={(e) => setMedName(e.target.value)}
              placeholder="Medication"
              className="rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <input
              aria-label="Medication dosage"
              required
              value={medDose}
              onChange={(e) => setMedDose(e.target.value)}
              placeholder="500 mg"
              className="rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <input
              aria-label="Medication frequency"
              required
              value={medFreq}
              onChange={(e) => setMedFreq(e.target.value)}
              placeholder="BD"
              className="rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <button
              type="submit"
              className="rounded bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-800 sm:col-span-3"
            >
              Add Active Medication
            </button>
          </form>
        </div>
      </div>

      <div className="space-y-2 rounded-lg border border-slate-200 p-4">
        <h3 className="text-sm font-semibold text-slate-900">
          Versioned Private Document Registry ({documents.length})
        </h3>
        {documents.length === 0 ? (
          <p className="text-xs text-slate-500">
            No private documents registered yet (default driver: METADATA_ONLY; configure LOCAL_PRIVATE on-prem or S3_PRIVATE ap-south-1 for binary retrieval).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 uppercase text-slate-500">
                <tr>
                  <th scope="col" className="px-2.5 py-2 font-medium">Title / Version</th>
                  <th scope="col" className="px-2.5 py-2 font-medium">Category</th>
                  <th scope="col" className="px-2.5 py-2 font-medium">Driver</th>
                  <th scope="col" className="px-2.5 py-2 font-medium">SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {documents.map((doc) => (
                  <tr key={doc.id}>
                    <td className="px-2.5 py-2 font-medium text-slate-900">
                      {doc.title} <span className="font-mono text-slate-500">v{doc.version}</span>
                    </td>
                    <td className="px-2.5 py-2">{doc.category}</td>
                    <td className="px-2.5 py-2 font-mono">{doc.storageDriver}</td>
                    <td className="px-2.5 py-2 font-mono text-[11px] text-slate-600">
                      {doc.sha256Hex.slice(0, 16)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
