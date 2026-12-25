import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { formatDateTime, formatInr } from "@/lib/format";
import { PRINT_NON_FISCAL_BILL_NOTICE } from "@/lib/print-document";
import { getBillPrintData } from "@/services/print-service";
import { PrintToolbar } from "@/components/PrintToolbar";
import { PrintAccessDenied } from "@/components/PrintAccessDenied";
import { PrintSpecimenStamp } from "@/components/reality/PrintSpecimenStamp";

export const dynamic = "force-dynamic";

export default async function PrintBillPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");
  const { id } = await params;

  let data: Awaited<ReturnType<typeof getBillPrintData>>;
  try {
    data = await getBillPrintData(id, actor);
  } catch (err) {
    if (err instanceof AppError && err.statusCode === 404) notFound();
    if (err instanceof AppError && err.statusCode === 403) {
      return <PrintAccessDenied message={err.message} />;
    }
    throw err;
  }

  const { bill, gst, hasRefunds, snapshotDigest, printedAt, printedByName } = data;

  return (
    <>
      <PrintToolbar
        backHref={`/billing/${bill.id}`}
        backLabel="Back to Bill Detail"
        title={`Bill / Receipt — ${bill.billNumber}`}
      />
      <article className="print-sheet mx-auto max-w-4xl rounded-xl border border-slate-300 bg-white p-8 text-slate-900 shadow-sm">
        <PrintSpecimenStamp docType="BILL" generatedAt={printedAt} position="top" />
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
              {bill.organization.name}
            </p>
            <h1 className="text-xl font-bold text-slate-900">
              {bill.facility.name} ({bill.facility.code})
            </h1>
            <p className="mt-0.5 text-xs text-slate-600">
              GSTIN: Configure facility GSTIN before live tax invoicing
            </p>
          </div>
          <div className="text-right text-xs">
            <p className="font-mono text-sm font-bold text-slate-900">{bill.billNumber}</p>
            <p className="mt-0.5 text-slate-700">
              Status: <strong>{bill.paymentStatus}</strong>
              {hasRefunds ? " · HAS REFUNDS" : ""}
            </p>
            <p className="text-slate-600">Issued: {formatDateTime(bill.createdAt)}</p>
          </div>
        </header>

        <div className="mt-4 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          {PRINT_NON_FISCAL_BILL_NOTICE}
        </div>

        <section className="mt-5 grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-2">
          <div>
            <p className="font-semibold uppercase tracking-wide text-slate-500">Patient</p>
            <p className="mt-1 text-sm font-bold text-slate-900">{bill.patient.fullName}</p>
            <p className="font-mono text-slate-700">UHID: {bill.patient.uhid}</p>
            <p className="text-slate-700">
              {bill.patient.ageYears} yrs · {bill.patient.gender}
            </p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wide text-slate-500">
              Encounter Context
            </p>
            {bill.admission ? (
              <p className="mt-1 text-slate-800">
                IPD · {bill.admission.bed.ward.name} (Bed {bill.admission.bed.bedNumber})
                <br />
                Admitted: {formatDateTime(bill.admission.admissionAt)} ({bill.admission.status})
              </p>
            ) : (
              <p className="mt-1 text-slate-700">OPD / Direct Billing</p>
            )}
          </div>
        </section>

        <section className="mt-6">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Line Items (Integer-Paise Ledger)
          </h2>
          <div className="overflow-x-auto">
          <table className="min-w-full border-collapse border border-slate-300 text-left text-xs">
            <thead className="bg-slate-100 uppercase text-slate-700">
              <tr>
                <th scope="col" className="border border-slate-300 px-2.5 py-2">Category</th>
                <th scope="col" className="border border-slate-300 px-2.5 py-2">Description</th>
                <th scope="col" className="border border-slate-300 px-2.5 py-2 text-right">Qty</th>
                <th scope="col" className="border border-slate-300 px-2.5 py-2 text-right">Unit Rate</th>
                <th scope="col" className="border border-slate-300 px-2.5 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {bill.items.map((item) => (
                <tr key={item.id}>
                  <td className="border border-slate-300 px-2.5 py-2">{item.category}</td>
                  <td className="border border-slate-300 px-2.5 py-2">{item.description}</td>
                  <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                    {item.quantity}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                    {formatInr(item.unitPricePaise)}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-2 text-right font-mono font-semibold">
                    {formatInr(item.totalPaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>

        <section className="mt-4 flex justify-end">
          <dl className="w-full max-w-xs space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-600">Subtotal</dt>
              <dd className="font-mono">{formatInr(bill.subtotalPaise)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Discount</dt>
              <dd className="font-mono">-{formatInr(bill.discountPaise)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">CGST ({gst.cgstRateLabel})</dt>
              <dd className="font-mono">{formatInr(gst.cgstPaise)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">SGST ({gst.sgstRateLabel})</dt>
              <dd className="font-mono">{formatInr(gst.sgstPaise)}</dd>
            </div>
            <div className="flex justify-between border-t border-slate-300 pt-1 text-sm font-bold">
              <dt>Grand Total</dt>
              <dd className="font-mono">{formatInr(bill.grandTotalPaise)}</dd>
            </div>
            <div className="flex justify-between text-emerald-800">
              <dt>Net Paid</dt>
              <dd className="font-mono">{formatInr(bill.amountPaidPaise)}</dd>
            </div>
            <div className="flex justify-between font-semibold text-slate-900">
              <dt>Balance Due</dt>
              <dd className="font-mono">{formatInr(bill.balancePaise)}</dd>
            </div>
          </dl>
        </section>

        <section className="mt-6">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Immutable Payment &amp; Refund Ledger
          </h2>
          {bill.payments.length === 0 ? (
            <p className="text-xs text-slate-600">No payments or refunds recorded.</p>
          ) : (
            <div className="overflow-x-auto">
            <table className="min-w-full border-collapse border border-slate-300 text-left text-xs">
              <thead className="bg-slate-100 uppercase text-slate-700">
                <tr>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">Type</th>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">Date (IST)</th>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">Mode</th>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">Ref / Reason</th>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2">Recorded By</th>
                  <th scope="col" className="border border-slate-300 px-2.5 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {bill.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="border border-slate-300 px-2.5 py-2 font-semibold">
                      {p.kind}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2">
                      {formatDateTime(p.paidAt)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2">{p.mode}</td>
                    <td className="border border-slate-300 px-2.5 py-2">
                      {p.reference ?? p.reason ?? "—"}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2">
                      {p.recordedBy.name}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 text-right font-mono font-semibold">
                      {p.kind === "REFUND" ? "-" : ""}
                      {formatInr(p.amountPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </section>

        <footer className="mt-8 border-t border-slate-300 pt-3 text-[11px] text-slate-600">
          <p className="font-mono break-all">Snapshot SHA-256: {snapshotDigest}</p>
          <p className="mt-1">
            Printed: {formatDateTime(printedAt)} IST · Authorized Viewer: {printedByName}
          </p>
        </footer>
        <PrintSpecimenStamp docType="BILL" generatedAt={printedAt} position="bottom" />
      </article>
    </>
  );
}
