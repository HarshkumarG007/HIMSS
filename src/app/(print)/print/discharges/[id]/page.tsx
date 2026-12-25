import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { formatDateTime, formatInr } from "@/lib/format";
import { PRINT_CLINICAL_DISCLAIMER } from "@/lib/print-document";
import { getDischargePrintData } from "@/services/print-service";
import { PrintToolbar } from "@/components/PrintToolbar";
import { PrintAccessDenied } from "@/components/PrintAccessDenied";
import { PrintSpecimenStamp } from "@/components/reality/PrintSpecimenStamp";

export const dynamic = "force-dynamic";

export default async function PrintDischargePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");
  const { id } = await params;

  let data: Awaited<ReturnType<typeof getDischargePrintData>>;
  try {
    data = await getDischargePrintData(id, actor);
  } catch (err) {
    if (err instanceof AppError && err.statusCode === 404) notFound();
    if (err instanceof AppError && err.statusCode === 403) {
      return <PrintAccessDenied message={err.message} />;
    }
    throw err;
  }

  const { discharge, consultations, snapshotDigest, printedAt, printedByName } = data;
  const adm = discharge.admission;

  return (
    <>
      <PrintToolbar
        backHref="/discharges"
        backLabel="Back to Discharges"
        title={`Discharge Summary — ${adm.patient.uhid}`}
      />
      <article className="print-sheet mx-auto max-w-4xl rounded-xl border border-slate-300 bg-white p-8 text-slate-900 shadow-sm">
        <PrintSpecimenStamp docType="DISCHARGE" generatedAt={printedAt} position="top" />
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
              {discharge.organization.name}
            </p>
            <h1 className="text-xl font-bold text-slate-900">
              {discharge.facility.name} ({discharge.facility.code})
            </h1>
            <p className="mt-0.5 text-xs text-slate-600">
              Inpatient Discharge Summary (Immutable Issued Snapshot)
            </p>
          </div>
          <div className="text-right text-xs">
            <p className="font-mono font-semibold text-slate-900">ID: {discharge.id}</p>
            <p className="mt-0.5 text-slate-700">
              Final Status: <strong>{discharge.finalStatus}</strong>
            </p>
            <p className="text-slate-600">
              Discharged: {formatDateTime(discharge.dischargeAt)}
            </p>
          </div>
        </header>

        {discharge.adminOverrideUsed && (
          <div className="mt-4 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            <strong>PENDING DUES OVERRIDE USED:</strong>{" "}
            {discharge.overrideReason ?? "Admin override recorded"}
            {discharge.overrideBy ? ` · Approved by ${discharge.overrideBy.name}` : ""}
          </div>
        )}

        <section className="mt-5 grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-2">
          <div>
            <p className="font-semibold uppercase tracking-wide text-slate-500">Patient</p>
            <p className="mt-1 text-sm font-bold text-slate-900">{adm.patient.fullName}</p>
            <p className="font-mono text-slate-700">UHID: {adm.patient.uhid}</p>
            <p className="text-slate-700">
              {adm.patient.ageYears} yrs · {adm.patient.gender}
            </p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wide text-slate-500">
              Admission &amp; Attending Team
            </p>
            <p className="mt-1 text-sm font-bold text-slate-900">
              {adm.attendingDoctor.name}
            </p>
            <p className="text-slate-700">
              {adm.attendingDoctor.speciality} · {adm.bed.ward.name} (Bed {adm.bed.bedNumber})
            </p>
            <p className="text-slate-600">
              Admitted: {formatDateTime(adm.admissionAt)} · Discharged by{" "}
              {discharge.dischargedBy.name}
            </p>
          </div>
        </section>

        <section className="mt-5 space-y-3 text-sm">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Final Diagnosis
            </h2>
            <p className="mt-1 font-semibold text-slate-900">{discharge.diagnosis}</p>
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Course &amp; Discharge Summary
            </h2>
            <p className="mt-1 whitespace-pre-wrap text-slate-900">{discharge.summary}</p>
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Discharge Advice
            </h2>
            <p className="mt-1 whitespace-pre-wrap text-slate-900">{discharge.advice}</p>
          </div>
          {discharge.followUp && (
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Follow-Up Plan
              </h2>
              <p className="mt-1 whitespace-pre-wrap text-slate-900">{discharge.followUp}</p>
            </div>
          )}
        </section>

        {consultations.length > 0 && (
          <section className="mt-6 border-t border-slate-300 pt-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Signed Consultations &amp; Prescriptions During Stay
            </h2>
            <div className="space-y-3 text-xs">
              {consultations.map((c) => (
                <div key={c.id} className="rounded border border-slate-200 p-3">
                  <p className="font-semibold text-slate-900">
                    {c.diagnosis} {c.icd10Code ? `(${c.icd10Code})` : ""} ·{" "}
                    {c.signedAt ? formatDateTime(c.signedAt) : "Unsigned"}
                  </p>
                  {c.prescriptions.length > 0 && (
                    <ul className="mt-1 list-disc pl-5 text-slate-800">
                      {c.prescriptions.map((rx) => (
                        <li key={rx.id}>
                          <strong>{rx.medicineName}</strong> — {rx.dosage}, {rx.frequency},{" "}
                          {rx.duration}
                        </li>
                      ))}
                    </ul>
                  )}
                  {c.amendments.length > 0 && (
                    <p className="mt-1 text-amber-900">
                      Contains {c.amendments.length} append-only addendum(s) — verify full
                      record at /print/consultations/{c.id}.
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {adm.bill && (
          <section className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
            <span className="font-semibold text-slate-700">Billing Reference: </span>
            <span className="font-mono">{adm.bill.billNumber}</span> · Status:{" "}
            <strong>{adm.bill.paymentStatus}</strong> · Total{" "}
            {formatInr(adm.bill.grandTotalPaise)} · Balance{" "}
            {formatInr(adm.bill.balancePaise)}
          </section>
        )}

        <footer className="mt-8 border-t border-slate-300 pt-3 text-[11px] text-slate-600">
          <p>{PRINT_CLINICAL_DISCLAIMER}</p>
          <p className="mt-1 font-mono break-all">Snapshot SHA-256: {snapshotDigest}</p>
          <p className="mt-1">
            Printed: {formatDateTime(printedAt)} IST · Authorized Viewer: {printedByName}
          </p>
        </footer>
        <PrintSpecimenStamp docType="DISCHARGE" generatedAt={printedAt} position="bottom" />
      </article>
    </>
  );
}
