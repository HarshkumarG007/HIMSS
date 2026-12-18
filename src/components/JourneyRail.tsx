import { CheckCircle2, Circle, Clock } from "lucide-react";

interface JourneyRailProps {
  uhid: string;
  appointments: Array<{ id: string; status: string }>;
  consultationsCount: number;
  admissions: Array<{
    id: string;
    status: string;
    bed: { bedNumber: string };
    discharge: { id: string } | null;
  }>;
  bills: Array<{
    id: string;
    paymentStatus: string;
    balancePaise: number;
  }>;
}

export function JourneyRail({
  uhid,
  appointments,
  consultationsCount,
  admissions,
  bills,
}: JourneyRailProps) {
  const hasAppointments = appointments.length > 0;
  const hasConsultation =
    consultationsCount > 0 ||
    appointments.some((a) => a.status === "COMPLETED");
  const hasAdmission = admissions.length > 0;
  const activeAdmission = admissions.find((a) => a.status === "ADMITTED");
  const hasBill = bills.length > 0;
  const allBillsSettled =
    hasBill &&
    bills.every((b) => b.paymentStatus === "PAID" || b.paymentStatus === "NO_CHARGE");
  const hasDischarge = admissions.some((a) => Boolean(a.discharge));

  const stages = [
    {
      label: "1. Registered",
      detail: uhid,
      state: "done" as const,
    },
    {
      label: "2. OPD Appointment",
      detail: hasAppointments
        ? `${appointments.length} visit(s)`
        : "Not booked",
      state: hasAppointments ? ("done" as const) : ("next" as const),
    },
    {
      label: "3. Consultation",
      detail: hasConsultation ? "Recorded" : "Pending visit",
      state: hasConsultation
        ? ("done" as const)
        : hasAppointments
          ? ("next" as const)
          : ("todo" as const),
    },
    {
      label: "4. IPD Admission",
      detail: activeAdmission
        ? `Bed ${activeAdmission.bed.bedNumber}`
        : hasAdmission
          ? "Completed"
          : "OPD only",
      state: hasAdmission ? ("done" as const) : ("todo" as const),
    },
    {
      label: "5. Billing & Payment",
      detail: !hasBill
        ? "No bill"
        : allBillsSettled
          ? "Settled (PAID)"
          : "Dues pending",
      state: allBillsSettled
        ? ("done" as const)
        : hasBill
          ? ("next" as const)
          : ("todo" as const),
    },
    {
      label: "6. Discharge",
      detail: hasDischarge
        ? "Bed released"
        : activeAdmission
          ? "Awaiting discharge"
          : "Not applicable",
      state: hasDischarge
        ? ("done" as const)
        : activeAdmission
          ? ("next" as const)
          : ("todo" as const),
    },
  ];

  const firstNextIdx = stages.findIndex((s) => s.state === "next");

  return (
    <section
      aria-label="Patient care journey"
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
        End-to-End Clinical Journey
      </p>
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
        {stages.map((stage, idx) => {
          const isCurrent = idx === firstNextIdx;
          const Icon =
            stage.state === "done"
              ? CheckCircle2
              : stage.state === "next"
                ? Clock
                : Circle;

          return (
            <li
              key={stage.label}
              aria-current={isCurrent ? "step" : undefined}
              className={`rounded-lg border px-3 py-2.5 ${
                stage.state === "done"
                  ? "border-emerald-200 bg-emerald-50/70 text-emerald-950"
                  : stage.state === "next"
                    ? "border-teal-300 bg-teal-50/70 text-teal-950"
                    : "border-slate-200 bg-slate-50/60 text-slate-500"
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    stage.state === "done"
                      ? "text-emerald-700"
                      : stage.state === "next"
                        ? "text-teal-700"
                        : "text-slate-400"
                  }`}
                  aria-hidden="true"
                />
                <span>{stage.label}</span>
              </div>
              <p className="mt-1 truncate text-[11px] opacity-85">
                {stage.detail}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
