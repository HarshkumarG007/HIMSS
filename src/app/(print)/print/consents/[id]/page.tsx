import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { formatDateTime, formatInr } from "@/lib/format";
import { PRINT_CONSENT_NOTICE } from "@/lib/print-document";
import { getConsentPrintData } from "@/services/print-service";
import { PrintToolbar } from "@/components/PrintToolbar";
import { PrintAccessDenied } from "@/components/PrintAccessDenied";
import { PrintSpecimenStamp } from "@/components/reality/PrintSpecimenStamp";

export const dynamic = "force-dynamic";

export default async function PrintConsentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");
  const { id } = await params;

  let data: Awaited<ReturnType<typeof getConsentPrintData>>;
  try {
    data = await getConsentPrintData(id, actor);
  } catch (err) {
    if (err instanceof AppError && err.statusCode === 404) notFound();
    if (err instanceof AppError && err.statusCode === 403) {
      return <PrintAccessDenied message={err.message} />;
    }
    throw err;
  }

  const { consent, snapshotDigest, printedAt, printedByName } = data;
  const statusLabel = consent.revokedAt
    ? "REVOKED"
    : consent.consentGiven
      ? "GRANTED (ACTIVE)"
      : "DECLINED";

  return (
    <>
      <PrintToolbar
        backHref="/hic"
        backLabel="Back to HIC Foundation"
        title={`CareConsent Receipt — ${consent.patient.uhid}`}
      />
      <article className="print-sheet mx-auto max-w-4xl rounded-xl border border-slate-300 bg-white p-8 text-slate-900 shadow-sm">
        <PrintSpecimenStamp docType="CARE_CONSENT" generatedAt={printedAt} position="top" />
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
              {consent.organization.name}
            </p>
            <h1 className="text-xl font-bold text-slate-900">
              {consent.facility.name} ({consent.facility.code})
            </h1>
            <p className="mt-0.5 text-xs text-slate-600">
              Holistic &amp; Integrative Care — Service Consent Record
            </p>
          </div>
          <div className="text-right text-xs">
            <p className="font-mono font-semibold text-slate-900">ID: {consent.id}</p>
            <p className="mt-0.5 text-slate-700">
              Status: <strong>{statusLabel}</strong>
            </p>
            <p className="text-slate-600">
              Version: {consent.version} · Language: {consent.language}
            </p>
          </div>
        </header>

        <section className="mt-5 grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-2">
          <div>
            <p className="font-semibold uppercase tracking-wide text-slate-500">Patient</p>
            <p className="mt-1 text-sm font-bold text-slate-900">{consent.patient.fullName}</p>
            <p className="font-mono text-slate-700">UHID: {consent.patient.uhid}</p>
            <p className="text-slate-700">
              {consent.patient.ageYears} yrs · {consent.patient.gender}
            </p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wide text-slate-500">
              Service &amp; Disclosed Fee (Pre-Consent)
            </p>
            <p className="mt-1 text-sm font-bold text-slate-900">
              {consent.careService.nameEn}
            </p>
            <p className="text-slate-700">{consent.careService.nameHi}</p>
            <p className="mt-1 font-mono text-slate-900">
              Fee Disclosed: <strong>{formatInr(consent.feePaiseDisclosed)}</strong> (Code:{" "}
              {consent.careService.code})
            </p>
          </div>
        </section>

        <section className="mt-5 space-y-2 rounded-lg border border-slate-200 p-4 text-xs">
          <p>
            <strong>Consent Outcome:</strong> {statusLabel}
          </p>
          <p>
            <strong>Recorded By:</strong> {consent.recordedBy.name} ·{" "}
            {formatDateTime(consent.createdAt)}
          </p>
          {consent.consentedAt && (
            <p>
              <strong>Consented At:</strong> {formatDateTime(consent.consentedAt)}
            </p>
          )}
          {consent.revokedAt && (
            <p className="text-red-900">
              <strong>Revoked At:</strong> {formatDateTime(consent.revokedAt)}
              {consent.revokedReason ? ` · Reason: ${consent.revokedReason}` : ""}
            </p>
          )}
          <p className="mt-2 font-mono break-all text-slate-700">
            Disclosed Consent Text SHA-256: {consent.consentTextHash}
          </p>
        </section>

        <div className="mt-4 rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          {PRINT_CONSENT_NOTICE}
        </div>

        <footer className="mt-8 border-t border-slate-300 pt-3 text-[11px] text-slate-600">
          <p className="font-mono break-all">Snapshot SHA-256: {snapshotDigest}</p>
          <p className="mt-1">
            Printed: {formatDateTime(printedAt)} IST · Authorized Viewer: {printedByName}
          </p>
        </footer>
        <PrintSpecimenStamp docType="CARE_CONSENT" generatedAt={printedAt} position="bottom" />
      </article>
    </>
  );
}
