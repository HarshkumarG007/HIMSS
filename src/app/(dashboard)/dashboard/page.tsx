import Link from "next/link";
import { redirect } from "next/navigation";
import {
  BedDouble,
  CalendarClock,
  Hospital,
  ReceiptIndianRupee,
  Users,
  BedSingle,
  ArrowRight,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { getDashboardSummary } from "@/services/dashboard-service";
import { formatDateTime, formatInr } from "@/lib/format";
import { StatusBadge } from "@/components/StatusBadge";

import { canViewFinancialSummary } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  let data: Awaited<ReturnType<typeof getDashboardSummary>> | null = null;
  let dbError: string | null = null;

  try {
    data = await getDashboardSummary(user);
  } catch {
    dbError =
      "Database connection is not ready yet. Ensure PostgreSQL is running and migrations/seed have been applied.";
  }

  if (dbError || !data) {
    return (
      <div className="mx-auto max-w-4xl rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
        <h1 className="text-lg font-semibold">Database Setup Required</h1>
        <p className="mt-2 text-sm">{dbError}</p>
      </div>
    );
  }

  const { kpis, recentAppointments, activeInpatients } = data;

  const cards = [
    {
      label: user.role === "DOCTOR" ? "Assigned Patients" : "Total Patients",
      value: String(kpis.totalPatients),
      sub:
        user.role === "DOCTOR"
          ? "Patients under your care"
          : "Registered UHID records",
      href: "/patients",
      icon: Users,
      tone: "text-teal-700 bg-teal-50",
    },
    {
      label: "Today's Appointments",
      value: String(kpis.todaysAppointments),
      sub: user.role === "DOCTOR" ? "Assigned to you today" : "Active today",
      href: "/appointments",
      icon: CalendarClock,
      tone: "text-indigo-700 bg-indigo-50",
    },
    {
      label: "Occupied Beds",
      value: `${kpis.occupiedBeds} / ${kpis.totalBeds}`,
      sub: `${kpis.cleaningBeds} cleaning • ${kpis.maintenanceBeds} maint.`,
      href: user.role === "DOCTOR" ? "/admissions" : "/wards",
      icon: BedDouble,
      tone: "text-blue-700 bg-blue-50",
    },
    {
      label: "Available Beds",
      value: String(kpis.availableBeds),
      sub: "Ready for IPD allocation",
      href: user.role === "DOCTOR" ? "/admissions" : "/wards",
      icon: BedSingle,
      tone: "text-emerald-700 bg-emerald-50",
    },
    {
      label: user.role === "DOCTOR" ? "My Active Admissions" : "Active Admissions",
      value: String(kpis.activeAdmissions),
      sub: user.role === "DOCTOR" ? "Assigned inpatients" : "Current IPD inpatients",
      href: "/admissions",
      icon: Hospital,
      tone: "text-sky-700 bg-sky-50",
    },
    ...(canViewFinancialSummary(user.role) && kpis.pendingDuesPaise !== null
      ? [
          {
            label: "Pending Dues",
            value: formatInr(kpis.pendingDuesPaise),
            sub: `${kpis.pendingBillsCount ?? 0} unpaid/partial bills`,
            href: "/billing",
            icon: ReceiptIndianRupee,
            tone: "text-red-700 bg-red-50",
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">
            Hospital Operations Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Live database metrics across registration, OPD, IPD beds, billing, and discharge.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {(user.role === "ADMIN" || user.role === "RECEPTION") && (
            <>
              <Link
                href="/patients"
                className="rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-teal-800"
              >
                + Register Patient
              </Link>
              <Link
                href="/appointments"
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                + Book Appointment
              </Link>
            </>
          )}
          {user.role === "DOCTOR" && (
            <Link
              href="/consultations"
              className="rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-teal-800"
            >
              Open Consultations
            </Link>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.label}
              href={card.href}
              className="group rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-teal-300"
            >
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-medium text-slate-600">
                    {card.label}
                  </p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                    {card.value}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">{card.sub}</p>
                </div>
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-lg ${card.tone}`}
                >
                  <Icon className="h-5 w-5" />
                </div>
              </div>
              <div className="mt-4 flex items-center gap-1 text-xs font-medium text-teal-700 group-hover:underline">
                <span>View module</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </div>
            </Link>
          );
        })}
      </div>

      {/* Tables */}
      <div className="grid gap-6 xl:grid-cols-2">
        {/* Recent Appointments */}
        <section className="min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">
              Recent Appointments
            </h2>
            <Link
              href="/appointments"
              className="text-xs font-medium text-teal-700 hover:underline"
            >
              View all
            </Link>
          </div>

          {recentAppointments.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">
              No appointments recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">Patient</th>
                    <th scope="col" className="px-4 py-3 font-medium">Doctor</th>
                    <th scope="col" className="px-4 py-3 font-medium">Slot</th>
                    <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {recentAppointments.map((appt) => (
                    <tr key={appt.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <Link
                          href={`/patients/${appt.patient.id}`}
                          className="font-medium text-slate-900 hover:text-teal-700"
                        >
                          {appt.patient.fullName}
                        </Link>
                        <p className="font-mono text-xs text-slate-500">
                          {appt.patient.uhid}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {appt.doctor.name}
                        <p className="text-xs text-slate-500">
                          {appt.doctor.department}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {formatDateTime(appt.scheduledAt)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={appt.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Active Inpatients */}
        <section className="min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">
              Current IPD Inpatients
            </h2>
            <Link
              href="/admissions"
              className="text-xs font-medium text-teal-700 hover:underline"
            >
              Manage admissions
            </Link>
          </div>

          {activeInpatients.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">
              No active IPD admissions currently.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">Patient</th>
                    <th scope="col" className="px-4 py-3 font-medium">Bed / Ward</th>
                    <th scope="col" className="px-4 py-3 font-medium">Doctor</th>
                    {canViewFinancialSummary(user.role) && (
                      <th scope="col" className="px-4 py-3 font-medium">Billing</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {activeInpatients.map((adm) => {
                    const admBill =
                      "bill" in adm
                        ? (adm.bill as {
                            paymentStatus: string;
                            balancePaise: number;
                          } | null)
                        : null;
                    return (
                      <tr key={adm.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <Link
                            href={`/patients/${adm.patient.id}`}
                            className="font-medium text-slate-900 hover:text-teal-700"
                          >
                            {adm.patient.fullName}
                          </Link>
                          <p className="font-mono text-xs text-slate-500">
                            {adm.patient.uhid}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          <span className="font-mono font-medium">
                            {adm.bed.bedNumber}
                          </span>
                          <p className="text-xs text-slate-500">
                            {adm.bed.ward.name}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {adm.attendingDoctor.name}
                        </td>
                        {canViewFinancialSummary(user.role) && (
                          <td className="px-4 py-3">
                            {admBill ? (
                              <div>
                                <StatusBadge status={admBill.paymentStatus} />
                                <p className="mt-1 text-xs tabular-nums text-slate-600">
                                  Due: {formatInr(admBill.balancePaise)}
                                </p>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-500">
                                No bill yet
                              </span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
