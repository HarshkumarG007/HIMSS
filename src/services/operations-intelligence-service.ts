import { withTenantRead } from "@/lib/prisma";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import {
  computeAvgStayHours,
  computeRatePct,
  computeReceivablesAgingPaise,
  computeWaitTimeStatsMinutes,
} from "@/lib/operations-math";

/**
 * Aggregated Hospital Operations Intelligence (Slice 5).
 * Returns ZERO patient names or individual clinical records — tenant-scoped aggregates only.
 */
export async function getOperationsIntelligence(
  windowDays: number,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "reports:read");
  const tenant = requireTenantContext(verified);
  const safeDays = [7, 30, 90].includes(windowDays) ? windowDays : 30;
  const now = new Date();
  const since = new Date(now.getTime() - safeDays * 86_400_000);
  const stalledCutoff = new Date(now.getTime() - 24 * 3_600_000);

  return withTenantRead(tenant, async (tx) => {
    const [
      tokens,
      appointments,
      bedGroups,
      discharges,
      openBills,
      doctors,
      stalledReferralsCount,
    ] = await Promise.all([
      tx.queueToken.findMany({
        where: { createdAt: { gte: since } },
        select: { status: true, checkedInAt: true, calledAt: true },
        take: 10000,
      }),
      tx.appointment.findMany({
        where: { scheduledAt: { gte: since } },
        select: { status: true, doctorId: true },
        take: 10000,
      }),
      tx.bed.groupBy({
        by: ["status"],
        _count: { _all: true },
      }),
      tx.discharge.findMany({
        where: { dischargeAt: { gte: since } },
        select: {
          dischargeAt: true,
          admission: { select: { admissionAt: true } },
        },
        take: 5000,
      }),
      tx.bill.findMany({
        where: { balancePaise: { gt: 0 } },
        select: { balancePaise: true, createdAt: true },
        take: 10000,
      }),
      tx.doctor.findMany({
        where: { active: true },
        select: { id: true, name: true, department: true },
        orderBy: { name: "asc" },
      }),
      tx.careReferral.count({
        where: { status: "OPEN", createdAt: { lte: stalledCutoff } },
      }),
    ]);

    const waitTime = computeWaitTimeStatsMinutes(tokens);
    const noShowTokens = tokens.filter((t) => t.status === "NO_SHOW").length;
    const totalAppointments = appointments.length;
    const completedAppointments = appointments.filter((a) => a.status === "COMPLETED").length;
    const cancelledAppointments = appointments.filter((a) => a.status === "CANCELLED").length;

    let occupiedBeds = 0;
    let totalBeds = 0;
    for (const bg of bedGroups) {
      totalBeds += bg._count._all;
      if (bg.status === "OCCUPIED") occupiedBeds = bg._count._all;
    }

    const avgLengthOfStayHours = computeAvgStayHours(
      discharges.map((d) => ({
        admissionAt: d.admission.admissionAt,
        dischargeAt: d.dischargeAt,
      }))
    );

    const receivablesAgingPaise = computeReceivablesAgingPaise(openBills, now);

    const doctorCounts = new Map<string, { scheduled: number; completed: number }>();
    for (const appt of appointments) {
      const entry = doctorCounts.get(appt.doctorId) ?? { scheduled: 0, completed: 0 };
      if (appt.status !== "CANCELLED") entry.scheduled += 1;
      if (appt.status === "COMPLETED") entry.completed += 1;
      doctorCounts.set(appt.doctorId, entry);
    }

    const doctorUtilization = doctors.map((d) => {
      const stats = doctorCounts.get(d.id) ?? { scheduled: 0, completed: 0 };
      return {
        doctorId: d.id,
        name: d.name,
        department: d.department,
        scheduledCount: stats.scheduled,
        completedCount: stats.completed,
        completionRatePct: computeRatePct(stats.completed, stats.scheduled),
      };
    });

    return {
      windowDays: safeDays,
      generatedAt: now.toISOString(),
      waitTime,
      appointments: {
        total: totalAppointments,
        completed: completedAppointments,
        cancelled: cancelledAppointments,
        noShowTokens,
        completionRatePct: computeRatePct(completedAppointments, totalAppointments),
        noShowRatePct: computeRatePct(noShowTokens, tokens.length),
      },
      beds: {
        occupiedBeds,
        totalBeds,
        occupancyRatePct: computeRatePct(occupiedBeds, totalBeds),
      },
      avgLengthOfStayHours,
      receivablesAgingPaise,
      stalledReferralsCount,
      doctorUtilization,
      deferredMetrics: [
        { metric: "Pharmacy stock-out frequency", reason: "Requires Milestone 4 (Pharmacy Inventory)" },
        { metric: "Laboratory turnaround time (TAT)", reason: "Requires Milestone 4 (LIS)" },
      ],
    };
  });
}
