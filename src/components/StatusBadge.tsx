import {
  AlertCircle,
  BedDouble,
  CalendarCheck2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Hospital,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  UserCheck,
  UserCog,
  Wrench,
  XCircle,
} from "lucide-react";

const STATUS_STYLES: Record<string, string> = {
  // Appointment
  BOOKED: "bg-blue-50 text-blue-800 border-blue-200",
  CONFIRMED: "bg-indigo-50 text-indigo-800 border-indigo-200",
  CHECKED_IN: "bg-amber-50 text-amber-900 border-amber-300",
  COMPLETED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  CANCELLED: "bg-red-50 text-red-800 border-red-200",
  // Beds
  AVAILABLE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  OCCUPIED: "bg-blue-50 text-blue-800 border-blue-200",
  CLEANING: "bg-amber-50 text-amber-900 border-amber-300",
  MAINTENANCE: "bg-red-50 text-red-800 border-red-200",
  // Admissions
  ADMITTED: "bg-blue-50 text-blue-800 border-blue-200",
  DISCHARGED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  // Payments
  NO_CHARGE: "bg-slate-100 text-slate-700 border-slate-300",
  UNPAID: "bg-red-50 text-red-800 border-red-200",
  PARTIALLY_PAID: "bg-amber-50 text-amber-900 border-amber-300",
  PAID: "bg-emerald-50 text-emerald-800 border-emerald-200",
  // Roles & Account state
  ADMIN: "bg-purple-50 text-purple-800 border-purple-200",
  RECEPTION: "bg-teal-50 text-teal-800 border-teal-200",
  DOCTOR: "bg-sky-50 text-sky-800 border-sky-200",
  ACTIVE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  INACTIVE: "bg-slate-100 text-slate-700 border-slate-300",
  // Scheduling slots & sessions
  OPEN: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PAUSED: "bg-amber-50 text-amber-900 border-amber-300",
  CLOSED: "bg-slate-100 text-slate-700 border-slate-300",
  // Queue tokens & priorities
  ISSUED: "bg-blue-50 text-blue-800 border-blue-200",
  WAITING: "bg-amber-50 text-amber-900 border-amber-300",
  CALLED: "bg-indigo-50 text-indigo-800 border-indigo-200",
  IN_CONSULTATION: "bg-teal-50 text-teal-800 border-teal-200",
  ON_HOLD: "bg-slate-100 text-slate-700 border-slate-300",
  NO_SHOW: "bg-red-50 text-red-800 border-red-200",
  EMERGENCY: "bg-red-100 text-red-900 border-red-300",
  FOLLOW_UP: "bg-sky-50 text-sky-800 border-sky-200",
  ONSITE: "bg-teal-50 text-teal-800 border-teal-200",
  REMOTE: "bg-indigo-50 text-indigo-800 border-indigo-200",
  // Clinical safety & waitlist
  MILD: "bg-sky-50 text-sky-800 border-sky-200",
  MODERATE: "bg-amber-50 text-amber-900 border-amber-300",
  SEVERE: "bg-red-100 text-red-900 border-red-300",
  LIFE_THREATENING: "bg-red-800 text-white border-red-900",
  RESOLVED: "bg-slate-100 text-slate-700 border-slate-300",
  ENTERED_IN_ERROR: "bg-slate-100 text-slate-600 border-slate-300",
  NORMAL: "bg-emerald-50 text-emerald-800 border-emerald-200",
  ABNORMAL: "bg-amber-50 text-amber-900 border-amber-300",
  CRITICAL: "bg-red-800 text-white border-red-900",
  OFFERED: "bg-indigo-50 text-indigo-800 border-indigo-200",
  ACCEPTED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  EXPIRED: "bg-slate-100 text-slate-600 border-slate-300",
};

const STATUS_ICONS: Record<
  string,
  React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>
> = {
  BOOKED: Clock,
  CONFIRMED: CalendarCheck2,
  CHECKED_IN: UserCheck,
  COMPLETED: CheckCircle2,
  CANCELLED: XCircle,
  AVAILABLE: BedDouble,
  OCCUPIED: Hospital,
  CLEANING: Sparkles,
  MAINTENANCE: Wrench,
  ADMITTED: Hospital,
  DISCHARGED: ClipboardCheck,
  NO_CHARGE: ClipboardCheck,
  UNPAID: AlertCircle,
  PARTIALLY_PAID: Clock,
  PAID: CheckCircle2,
  ADMIN: ShieldCheck,
  RECEPTION: UserCog,
  DOCTOR: Stethoscope,
  ACTIVE: CheckCircle2,
  INACTIVE: XCircle,
  EMERGENCY: AlertCircle,
  IN_CONSULTATION: Stethoscope,
  NO_SHOW: XCircle,
};

export function StatusBadge({ status }: { status: string }) {
  const style =
    STATUS_STYLES[status] ?? "bg-slate-100 text-slate-700 border-slate-300";
  const Icon = STATUS_ICONS[status] ?? Clock;
  const label = status.replace(/_/g, " ");

  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium ${style}`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden={true} />
      <span>{label}</span>
    </span>
  );
}
