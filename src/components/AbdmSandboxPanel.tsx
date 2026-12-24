"use client";

import { useEffect, useState } from "react";
import { Download, ShieldCheck } from "lucide-react";

export function AbdmSandboxPanel() {
  const [patients, setPatients] = useState<Array<{ id: string; uhid: string; fullName: string }>>([]);
  const [selectedId, setSelectedId] = useState("");
  const [abhaId, setAbhaId] = useState("12-3456-7890-1234");
  const [bundleJson, setBundleJson] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/patients?limit=50", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setPatients(j.data?.patients ?? []))
      .catch(() => {});
  }, []);

  async function generateBundle() {
    setError(null);
    setBundleJson(null);
    if (!/^\d{2}-\d{4}-\d{4}-\d{4}$/.test(abhaId.trim())) {
      setError("Invalid synthetic ABHA format. Expected XX-XXXX-XXXX-XXXX.");
      return;
    }
    const res = await fetch(`/api/interoperability/fhir/patient/${encodeURIComponent(selectedId)}`, { cache: "no-store" });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to generate FHIR R4 bundle");
      return;
    }
    setBundleJson(JSON.stringify(json.data, null, 2));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">ABDM / FHIR R4 Local Sandbox Simulator</h1>
          <p className="text-sm text-slate-600">Validates ABHA format, exports read-only FHIR R4 bundles (strict UCUM), and strictly excludes MentalHealthNote records.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 ring-1 ring-amber-200">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          ₹0 Local Simulator — NOT Live NHA ABDM Certified
        </span>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-3">
        <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
          <option value="">Select synthetic patient…</option>
          {patients.map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.uhid})</option>)}
        </select>
        <input value={abhaId} onChange={(e) => setAbhaId(e.target.value)} placeholder="12-3456-7890-1234" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
        <button disabled={!selectedId} onClick={() => void generateBundle()} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          <Download className="h-4 w-4" aria-hidden="true" /> Generate FHIR R4 Bundle
        </button>
      </div>
      {bundleJson && (
        <pre className="max-h-96 overflow-auto rounded-xl border border-slate-200 bg-slate-950 p-4 text-xs text-emerald-200">{bundleJson}</pre>
      )}
    </div>
  );
}
