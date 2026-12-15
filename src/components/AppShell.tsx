"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  Activity,
  BedDouble,
  CalendarClock,
  ClipboardCheck,
  FileBarChart2,
  FileText,
  Hospital,
  LayoutDashboard,
  Menu,
  ReceiptIndianRupee,
  ShieldAlert,
  Stethoscope,
  UserCog,
  Users,
  X,
} from "lucide-react";
import type { AuthenticatedUser } from "@/lib/rbac";
import { LogoutButton } from "./LogoutButton";
import { StatusBadge } from "./StatusBadge";

interface NavItem {
  href: string;
  label: string;
  roles: Array<"ADMIN" | "RECEPTION" | "DOCTOR">;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", roles: ["ADMIN", "RECEPTION", "DOCTOR"], icon: LayoutDashboard },
  { href: "/patients", label: "Patients", roles: ["ADMIN", "RECEPTION", "DOCTOR"], icon: Users },
  { href: "/appointments", label: "Appointments", roles: ["ADMIN", "RECEPTION", "DOCTOR"], icon: CalendarClock },
  { href: "/consultations", label: "Consultations", roles: ["ADMIN", "DOCTOR"], icon: Stethoscope },
  { href: "/admissions", label: "IPD Admissions", roles: ["ADMIN", "RECEPTION", "DOCTOR"], icon: Hospital },
  { href: "/wards", label: "Wards & Beds", roles: ["ADMIN", "RECEPTION"], icon: BedDouble },
  { href: "/billing", label: "Billing & Payments", roles: ["ADMIN", "RECEPTION"], icon: ReceiptIndianRupee },
  { href: "/discharges", label: "Discharges", roles: ["ADMIN", "RECEPTION"], icon: ClipboardCheck },
  { href: "/reports", label: "Reports", roles: ["ADMIN", "RECEPTION"], icon: FileBarChart2 },
  { href: "/doctors", label: "Doctors", roles: ["ADMIN"], icon: FileText },
  { href: "/users", label: "Users", roles: ["ADMIN"], icon: UserCog },
  { href: "/audit-logs", label: "Audit Logs", roles: ["ADMIN"], icon: ShieldAlert },
];

export function AppShell({
  user,
  children,
}: {
  user: AuthenticatedUser;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role));

  const renderLinks = (onNavigate?: () => void) => (
    <nav className="flex-1 space-y-1 px-3 py-4">
      {visibleNav.map((item) => {
        const Icon = item.icon;
        const active =
          pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
              active
                ? "bg-teal-50 text-teal-800 ring-1 ring-teal-200"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Icon
              className={`h-4 w-4 shrink-0 ${
                active ? "text-teal-700" : "text-slate-400"
              }`}
            />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-700 text-white">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">CodeShape HIMS</p>
            <p className="text-[11px] text-slate-500">Clinical Operations</p>
          </div>
        </div>
        {renderLinks()}
        <div className="border-t border-slate-200 p-3 text-[11px] text-slate-500">
          Synthetic Demo MVP — Not for real clinical decisions.
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 flex w-72 flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white">
                  <Activity className="h-4 w-4" />
                </div>
                <span className="text-sm font-bold text-slate-900">
                  CodeShape HIMS
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderLinks(() => setMobileOpen(false))}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="hidden rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200 sm:inline-flex">
              Evaluation MVP • Synthetic Data Only
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium text-slate-900">{user.name}</p>
              <p className="text-xs text-slate-500">{user.email}</p>
            </div>
            <StatusBadge status={user.role} />
            <LogoutButton />
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
