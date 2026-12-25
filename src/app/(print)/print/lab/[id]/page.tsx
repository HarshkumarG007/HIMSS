import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { withTenantTransaction } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/tenant";
import { PrintAccessDenied } from "@/components/PrintAccessDenied";
import { PrintToolbar } from "@/components/PrintToolbar";
import { PrintSpecimenStamp } from "@/components/reality/PrintSpecimenStamp";
import { LabAccessionBarcode } from "@/components/LabAccessionBarcode";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function PrintLabReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "lab:read")) {
    return <PrintAccessDenied message="Your role cannot print laboratory reports." />;
  }
  const tenant = requireTenantContext(user);
  const { id } = await params;

  const order = await withTenantTransaction(tenant, async (tx) => {
    const found = await tx.labOrder.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: {
        patient: { select: { uhid: true, fullName: true, ageYears: true, gender: true } },
        test: true,
        results: { orderBy: [{ version: "desc" }] },
        facility: { select: { name: true, code: true } },
      },
    });
    if (found) {
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: user.id,
          action: "PRINT_VIEW",
          entityType: "LabOrder",
          entityId: found.id,
          details: { documentType: "LAB_REPORT", accessionNumber: found.accessionNumber },
        },
      });
    }
    return found;
  });

  if (!order) {
    return <PrintAccessDenied message="Laboratory report not found in this facility." />;
  }

  const printedAt = new Date();
  return (
    <>
      <PrintToolbar
        title={`Lab Report ${order.accessionNumber}`}
        backHref="/lab"
        backLabel="Back to Lab / LIS"
      />
      <article className="print-sheet mx-auto max-w-3xl rounded-xl border border-slate-300 bg-white p-8 text-slate-900 shadow-sm">
        <PrintSpecimenStamp docType="LAB_REPORT" generatedAt={printedAt} position="top" />
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-teal-700 pb-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-teal-700">{order.facility.name} ({order.facility.code})</p>
          <h1 className="text-2xl font-bold">Diagnostic Laboratory Report</h1>
          <p className="text-xs text-slate-600">Accession: {order.accessionNumber} · Status: {order.status} · Priority: {order.priority}</p>
        </div>
        <LabAccessionBarcode accessionNumber={order.accessionNumber} />
      </header>
      <section className="mt-4 grid gap-4 rounded-lg border border-slate-200 p-4 text-sm sm:grid-cols-2">
        <div>
          <p className="text-xs text-slate-500">Patient</p>
          <p className="font-semibold">{order.patient.fullName} ({order.patient.uhid})</p>
          <p className="text-xs text-slate-600">{order.patient.ageYears}y · {order.patient.gender}</p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Investigation</p>
          <p className="font-semibold">{order.test.name}</p>
          <p className="text-xs text-slate-600">{order.test.code}{order.test.loincCode ? ` · LOINC ${order.test.loincCode}` : ""} · {order.test.sampleType}</p>
        </div>
      </section>
      <div className="mt-6 overflow-x-auto">
      <table className="min-w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-slate-300 text-xs uppercase text-slate-600">
            <th className="py-2">Version</th>
            <th className="py-2">Result</th>
            <th className="py-2">Reference Range</th>
            <th className="py-2">Flag</th>
            <th className="py-2">Recorded</th>
          </tr>
        </thead>
        <tbody>
          {order.results.map((r) => (
            <tr key={r.id} className="border-b border-slate-100">
              <td className="py-2 font-mono text-xs">v{r.version}</td>
              <td className="py-2 font-semibold">{r.textValue} {r.unit ?? ""}</td>
              <td className="py-2 text-xs text-slate-600">{order.test.referenceRangeText ?? "—"}</td>
              <td className="py-2 text-xs font-bold">{r.interpretation}</td>
              <td className="py-2 text-xs">{formatDateTime(r.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {order.hasCriticalResult && (
        <p className="mt-4 rounded border border-red-300 bg-red-50 p-3 text-xs font-semibold text-red-900">
          Critical Value Alert — {order.criticalAckedAt ? `Acknowledged ${formatDateTime(order.criticalAckedAt)}: ${order.criticalAckNote}` : "Pending clinician acknowledgement"}
        </p>
      )}
        <p className="mt-8 text-xs text-slate-500">Generated from demonstration immutable lab ledger. Synthetic prototype only — validate clinically before patient care.</p>
        <PrintSpecimenStamp docType="LAB_REPORT" generatedAt={printedAt} position="bottom" />
      </article>
    </>
  );
}
