import { AlertTriangle, CheckCircle2, Circle, Clock } from "lucide-react";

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
  referralsCount?: number;
  openReferralsCount?: number;
  stalledReferralsCount?: number;
  followUpSummary?: string | null;
}

type StageState = "done" | "next" | "delayed" | "todo";

export function JourneyRail({
  uhid,
  appointments,
  consultationsCount,
  admissions,
  bills,
  referralsCount = 0,
  openReferralsCount = 0,
  stalledReferralsCount = 0,
  followUpSummary = null,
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

  const stages: Array<{ label: string; detail: string; state: StageState }> = [
    {
      label: "1. Registered",
      detail: uhid,
      state: "done",
    },
    {
      label: "2. OPD Appointment",
      detail: hasAppointments
        ? `${appointments.length} visit(s)`
        : "Not booked",
      state: hasAppointments ? "done" : "next",
    },
    {
      label: "3. Consultation",
      detail: hasConsultation ? "Recorded" : "Pending visit",
      state: hasConsultation ? "done" : hasAppointments ? "next" : "todo",
    },
    {
      label: "4. IPD Admission",
      detail: activeAdmission
        ? `Bed ${activeAdmission.bed.bedNumber}`
        : hasAdmission
          ? "Completed"
          : "OPD only",
      state: hasAdmission ? "done" : "todo",
    },
    {
      label: "5. Billing & Payment",
      detail: !hasBill
        ? "No bill"
        : allBillsSettled
          ? "Settled (PAID)"
          : "Dues pending",
      state: allBillsSettled ? "done" : hasBill ? "next" : "todo",
    },
    {
      label: "6. Discharge",
      detail: hasDischarge
        ? "Bed released"
        : activeAdmission
          ? "Awaiting discharge"
          : "Not applicable",
      state: hasDischarge ? "done" : activeAdmission ? "next" : "todo",
    },
    {
      label: "7. Allied / HIC Care",
      detail:
        stalledReferralsCount > 0
          ? `DELAYED (${stalledReferralsCount} >24h)`
          : openReferralsCount > 0
            ? `${openReferralsCount} open referral(s)`
            : referralsCount > 0
              ? `${referralsCount} resolved`
              : "None ordered",
      state:
        stalledReferralsCount > 0
          ? "delayed"
          : openReferralsCount > 0
            ? "next"
            : referralsCount > 0
              ? "done"
              : "todo",
    },
    {
      label: "8. Follow-Up",
      detail: followUpSummary ? followUpSummary : hasDischarge ? "Verify plan" : "Not scheduled",
      state: followUpSummary ? "done" : hasDischarge ? "next" : "todo",
    },
  ];

  const firstActiveIdx = stages.findIndex(
    (s) => s.state === "delayed" || s.state === "next"
  );

  return (
    <section
      aria-label="Patient care journey"
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
        End-to-End Clinical Journey (8 Stages)
      </p>
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
        {stages.map((stage, idx) => {
          const isCurrent = idx === firstActiveIdx;
          const Icon =
            stage.state === "done"
              ? CheckCircle2
              : stage.state === "delayed"
                ? AlertTriangle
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
                  : stage.state === "delayed"
                    ? "border-red-300 bg-red-50 text-red-950"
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
                      : stage.state === "delayed"
                        ? "text-red-700"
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
