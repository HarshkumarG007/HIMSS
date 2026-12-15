const STATUS_STYLES: Record<string, string> = {
  // Appointment
  BOOKED: "bg-blue-50 text-blue-700 ring-blue-200",
  CONFIRMED: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  CHECKED_IN: "bg-amber-50 text-amber-800 ring-amber-200",
  COMPLETED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  CANCELLED: "bg-red-50 text-red-700 ring-red-200",
  // Beds
  AVAILABLE: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  OCCUPIED: "bg-blue-50 text-blue-700 ring-blue-200",
  CLEANING: "bg-amber-50 text-amber-800 ring-amber-200",
  MAINTENANCE: "bg-red-50 text-red-700 ring-red-200",
  // Admissions
  ADMITTED: "bg-blue-50 text-blue-700 ring-blue-200",
  DISCHARGED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  // Payments
  UNPAID: "bg-red-50 text-red-700 ring-red-200",
  PARTIALLY_PAID: "bg-amber-50 text-amber-800 ring-amber-200",
  PAID: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  // Roles & Account state
  ADMIN: "bg-purple-50 text-purple-700 ring-purple-200",
  RECEPTION: "bg-teal-50 text-teal-700 ring-teal-200",
  DOCTOR: "bg-sky-50 text-sky-700 ring-sky-200",
  ACTIVE: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  INACTIVE: "bg-slate-100 text-slate-600 ring-slate-200",
};

export function StatusBadge({ status }: { status: string }) {
  const style =
    STATUS_STYLES[status] ?? "bg-slate-100 text-slate-700 ring-slate-200";
  const label = status.replace(/_/g, " ");

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${style}`}
    >
      {label}
    </span>
  );
}
