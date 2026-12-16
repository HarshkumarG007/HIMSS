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

  const renderLinks = (compact = false, onNavigate?: () => void) => (
    <nav className="flex-1 space-y-1 px-2.5 py-4" aria-label="Primary navigation">
      {visibleNav.map((item) => {
        const Icon = item.icon;
        const active =
          pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            title={compact ? item.label : undefined}
            aria-label={compact ? item.label : undefined}
            aria-current={active ? "page" : undefined}
            className={`flex items-center rounded-lg px-3 py-2.5 text-sm font-medium transition ${
              compact ? "justify-center" : "gap-3"
            } ${
              active
                ? "bg-teal-50 text-teal-800 ring-1 ring-teal-200"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Icon
              aria-hidden="true"
              className={`h-4 w-4 shrink-0 ${
                active ? "text-teal-700" : "text-slate-400"
              }`}
            />
            <span className={compact ? "sr-only" : undefined}>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-[#f4f7f7]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-teal-800 focus:px-3.5 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to content
      </a>

      {/* Tablet Icon Rail (768px - 1023px) */}
      <aside className="hidden w-16 shrink-0 flex-col border-r border-slate-200 bg-white md:flex lg:hidden">
        <div className="flex h-16 items-center justify-center border-b border-slate-200">
          <div
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-700 text-white"
            title="HIMSS Portal"
          >
            <Activity className="h-5 w-5" aria-hidden="true" />
          </div>
        </div>
        {renderLinks(true)}
      </aside>

      {/* Desktop Sidebar (1024px+) */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-700 text-white">
            <Activity className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">HIMSS Portal</p>
            <p className="text-[11px] text-slate-500">Clinical Operations</p>
          </div>
        </div>
        {renderLinks(false)}
        <div className="border-t border-slate-200 p-3 text-[11px] text-slate-500">
          HIMSS Portal — Synthetic Demo Workspace
        </div>
      </aside>

      {/* Mobile Drawer (<768px) */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 flex w-72 flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white">
                  <Activity className="h-4 w-4" aria-hidden="true" />
                </div>
                <span className="text-sm font-bold text-slate-900">
                  HIMSS Portal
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
            {renderLinks(false, () => setMobileOpen(false))}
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
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 md:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="hidden rounded bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900 ring-1 ring-amber-200 sm:inline-flex">
              Clinical Operations Suite • Synthetic Demo Data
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

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-7xl flex-1 p-4 focus:outline-none sm:p-6"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
