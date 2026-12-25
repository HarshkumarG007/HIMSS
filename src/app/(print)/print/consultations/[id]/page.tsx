import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { PRINT_CLINICAL_DISCLAIMER } from "@/lib/print-document";
import { getConsultationPrintData } from "@/services/print-service";
import { PrintToolbar } from "@/components/PrintToolbar";
import { PrintAccessDenied } from "@/components/PrintAccessDenied";
import { PrintSpecimenStamp } from "@/components/reality/PrintSpecimenStamp";

export const dynamic = "force-dynamic";

export default async function PrintConsultationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");
  const { id } = await params;

  let data: Awaited<ReturnType<typeof getConsultationPrintData>>;
  try {
    data = await getConsultationPrintData(id, actor);
  } catch (err) {
    if (err instanceof AppError && err.statusCode === 404) notFound();
    if (err instanceof AppError && err.statusCode === 403) {
      return <PrintAccessDenied message={err.message} />;
    }
    throw err;
  }

  const { consultation, activeAllergies, snapshotDigest, printedAt, printedByName } = data;
  const primaryCred = consultation.doctor.credentials[0] ?? null;
  const isAmended = consultation.amendments.length > 0;

  return (
    <>
      <PrintToolbar
        backHref={`/patients/${consultation.patientId}`}
        backLabel="Back to Patient Record"
        title={`Prescription & Consultation Snapshot — ${consultation.patient.uhid}`}
      />
      <article className="print-sheet mx-auto max-w-4xl rounded-xl border border-slate-300 bg-white p-8 text-slate-900 shadow-sm">
        <PrintSpecimenStamp docType="CONSULTATION" generatedAt={printedAt} position="top" />
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
              {consultation.organization.name}
            </p>
            <h1 className="text-xl font-bold text-slate-900">
              {consultation.facility.name} ({consultation.facility.code})
            </h1>
            <p className="mt-0.5 text-xs text-slate-600">
              OPD Consultation &amp; Prescription Summary
            </p>
          </div>
          <div className="text-right text-xs">
            <p className="font-mono font-semibold text-slate-900">
              ID: {consultation.id}
            </p>
            <p className="mt-0.5 text-slate-700">
              Status:{" "}
              <strong>
                {consultation.signedAt ? "SIGNED (IMMUTABLE)" : "UNSIGNED DRAFT"}
                {isAmended ? " · AMENDED" : ""}
              </strong>
            </p>
            {consultation.signedAt && (
              <p className="text-slate-600">
                Signed: {formatDateTime(consultation.signedAt)}
              </p>
            )}
          </div>
        </header>

        {isAmended && (
          <div className="mt-4 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            <strong>AMENDED RECORD:</strong> Original signed clinical notes and prescriptions
            below remain unchanged. {consultation.amendments.length} append-only addendum(s)
            are attached in chronological order.
          </div>
        )}

        <section className="mt-5 grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-2">
          <div>
            <p className="font-semibold uppercase tracking-wide text-slate-500">Patient</p>
            <p className="mt-1 text-sm font-bold text-slate-900">
              {consultation.patient.fullName}
            </p>
            <p className="font-mono text-slate-700">
              UHID: {consultation.patient.uhid}
            </p>
            <p className="text-slate-700">
              {consultation.patient.ageYears} yrs · {consultation.patient.gender}
            </p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wide text-slate-500">
              Prescribing Practitioner
            </p>
            <p className="mt-1 text-sm font-bold text-slate-900">
              {consultation.doctor.name}
            </p>
            <p className="text-slate-700">
              {consultation.doctor.speciality} · {consultation.doctor.department}
            </p>
            <p className="font-mono text-slate-600">
              {primaryCred
                ? `${primaryCred.issuingBody}: ${primaryCred.registrationNumber}`
                : "Reg. No.: Verify practitioner credential in facility registry"}
            </p>
          </div>
        </section>

        {activeAllergies.length > 0 && (
          <section className="mt-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-950">
            <strong className="uppercase">Active Allergies: </strong>
            {activeAllergies
              .map((a) => `${a.substance} (${a.severity} — ${a.reaction})`)
              .join("; ")}
          </section>
        )}

        {consultation.allergyConflictAcked && (
          <section className="mt-3 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            <strong>Allergy Conflict Override Acknowledged: </strong>
            {consultation.allergyConflictReason ?? "Recorded by clinician"}
          </section>
        )}

        <section className="mt-5 space-y-3 text-sm">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Presenting Symptoms
            </h2>
            <p className="mt-1 whitespace-pre-wrap text-slate-900">{consultation.symptoms}</p>
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Diagnosis
            </h2>
            <p className="mt-1 font-semibold text-slate-900">
              {consultation.diagnosis}
              {consultation.icd10Code ? ` (ICD-10: ${consultation.icd10Code})` : ""}
            </p>
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Clinical Notes
            </h2>
            <p className="mt-1 whitespace-pre-wrap text-slate-900">{consultation.notes}</p>
          </div>
        </section>

        <section className="mt-6">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Rx — Prescription Items (Original Signed Snapshot)
          </h2>
          {consultation.prescriptions.length === 0 ? (
            <p className="text-xs text-slate-600">No medications prescribed.</p>
          ) : (
            <div className="overflow-x-auto">
            <table className="min-w-full border-collapse border border-slate-300 text-left text-xs">
              <thead className="bg-slate-100 uppercase text-slate-700">
                <tr>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">#</th>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">Medicine</th>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">Dosage</th>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">Frequency</th>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">Duration</th>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">Instructions</th>
                </tr>
              </thead>
              <tbody>
                {consultation.prescriptions.map((rx, idx) => (
                  <tr key={rx.id}>
                    <td className="border border-slate-300 px-2.5 py-2 font-mono">{idx + 1}</td>
                    <td className="border border-slate-300 px-2.5 py-2 font-semibold">
                      {rx.medicineName}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2">{rx.dosage}</td>
                    <td className="border border-slate-300 px-2.5 py-2">{rx.frequency}</td>
                    <td className="border border-slate-300 px-2.5 py-2">{rx.duration}</td>
                    <td className="border border-slate-300 px-2.5 py-2">
                      {rx.instructions ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </section>

        <section className="mt-5 text-sm">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Advice / Follow-Up
          </h2>
          <p className="mt-1 whitespace-pre-wrap text-slate-900">{consultation.advice}</p>
        </section>

        {isAmended && (
          <section className="mt-6 border-t border-slate-300 pt-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-amber-900">
              Append-Only Clinical Addenda (Original Above Unchanged)
            </h2>
            <ol className="space-y-2 text-xs">
              {consultation.amendments.map((am, idx) => (
                <li key={am.id} className="rounded border border-amber-300 bg-amber-50 p-3">
                  <p className="font-semibold text-slate-900">
                    Addendum #{idx + 1} · {formatDateTime(am.createdAt)} · {am.author.name}
                  </p>
                  {am.addendumDiagnosis && (
                    <p className="mt-1 font-medium text-slate-900">
                      Updated Diagnosis Note: {am.addendumDiagnosis}
                    </p>
                  )}
                  <p className="mt-1 whitespace-pre-wrap text-slate-800">{am.amendmentText}</p>
                  <p className="mt-1 text-slate-600">Reason: {am.reason}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        <footer className="mt-8 border-t border-slate-300 pt-3 text-[11px] text-slate-600">
          <p>{PRINT_CLINICAL_DISCLAIMER}</p>
          <p className="mt-1 font-mono break-all">
            Snapshot SHA-256: {snapshotDigest}
          </p>
          <p className="mt-1">
            Printed: {formatDateTime(printedAt)} IST · Authorized Viewer: {printedByName}
          </p>
        </footer>
        <PrintSpecimenStamp docType="CONSULTATION" generatedAt={printedAt} position="bottom" />
      </article>
    </>
  );
}
