"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Activity,
  BedDouble,
  BellRing,
  Bot,
  Building2,
  CalendarClock,
  CalendarRange,
  ClipboardCheck,
  Coins,
  FileBarChart2,
  FileCode2,
  FileText,
  FlaskConical,
  Globe,
  Globe2,
  HandCoins,
  HeartHandshake,
  HeartPulse,
  Hospital,
  KeyRound,
  LayoutDashboard,
  ListOrdered,
  ListPlus,
  Menu,
  Pill,
  ReceiptIndianRupee,
  ShieldAlert,
  Siren,
  Stethoscope,
  UserCheck,
  UserCog,
  Users,
  Video,
  X,
} from "lucide-react";
import type { AuthenticatedUser } from "@/lib/rbac";
import type { DashboardFacility } from "./DashboardAuthProvider";
import {
  ensureFacilityFetchInstalled,
  registerFacilityFetchMount,
  subscribeFacilityContextChanged,
} from "@/lib/facility-fetch";
import {
  STAFF_LANG_BADGE,
  STAFF_LANG_ORDER,
  staffNavLabel,
  type StaffLang,
} from "@/lib/i18n/staff";
import { LogoutButton } from "./LogoutButton";
import { StatusBadge } from "./StatusBadge";
import { PathContextualWarning } from "@/components/reality/ContextualWarning";
import { APP_BRAND_NAME, NON_AFFILIATION_NOTICE } from "@/lib/reality/demo-enforcement";

import type { UserRole } from "@/generated/prisma/client";
import { ALL_USER_ROLES } from "@/lib/rbac";

interface NavItem {
  href: string;
  label: string;
  roles: readonly UserRole[];
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", roles: ALL_USER_ROLES, icon: LayoutDashboard },
  { href: "/patients", label: "Patients", roles: ["ADMIN", "RECEPTION", "DOCTOR", "NURSE", "PHARMACIST", "LAB_TECH", "BILLING_CLERK"], icon: Users },
  { href: "/appointments", label: "Appointments", roles: ["ADMIN", "RECEPTION", "DOCTOR", "NURSE", "LAB_TECH", "BILLING_CLERK"], icon: CalendarClock },
  { href: "/queue", label: "Queue Center", roles: ["ADMIN", "RECEPTION", "DOCTOR", "NURSE"], icon: ListOrdered },
  { href: "/waitlist", label: "Waitlist", roles: ["ADMIN", "RECEPTION"], icon: ListPlus },
  { href: "/scheduling", label: "Schedule & Capacity", roles: ["ADMIN", "RECEPTION", "DOCTOR", "NURSE"], icon: CalendarRange },
  { href: "/consultations", label: "Consultations", roles: ["ADMIN", "DOCTOR", "NURSE", "PHARMACIST"], icon: Stethoscope },
  { href: "/pharmacy", label: "Pharmacy", roles: ["ADMIN", "DOCTOR", "NURSE", "PHARMACIST"], icon: Pill },
  { href: "/lab", label: "Laboratory (LIS)", roles: ["ADMIN", "DOCTOR", "NURSE", "LAB_TECH"], icon: FlaskConical },
  { href: "/clinical/extended", label: "ICU, Vaccines & IDSP", roles: ["ADMIN", "DOCTOR", "NURSE", "LAB_TECH", "PHARMACIST"], icon: Activity },
  { href: "/field-drafts", label: "Field Draft Sync", roles: ["DOCTOR", "NURSE"], icon: ClipboardCheck },
  { href: "/ai-studio", label: "Local AI Studio", roles: ["ADMIN", "RECEPTION", "DOCTOR", "NURSE", "PHARMACIST", "LAB_TECH", "BILLING_CLERK"], icon: Bot },
  { href: "/follow-ups", label: "Follow-Ups & Consent", roles: ["ADMIN", "RECEPTION", "DOCTOR", "NURSE", "PRIVACY_OFFICER"], icon: BellRing },
  { href: "/continuity", label: "Safety & Continuity", roles: ["DOCTOR", "NURSE", "PHARMACIST", "LAB_TECH"], icon: HeartHandshake },
  { href: "/ecosystem", label: "Ecosystem & Incidents", roles: ["ADMIN", "RECEPTION", "DOCTOR", "NURSE", "PHARMACIST", "LAB_TECH"], icon: Globe2 },
  { href: "/hic", label: "Holistic Care", roles: ["ADMIN", "RECEPTION", "DOCTOR"], icon: HeartPulse },
  { href: "/telemedicine", label: "Telemedicine", roles: ["ADMIN", "DOCTOR", "NURSE"], icon: Video },
  { href: "/portal", label: "Patient Portal", roles: ["ADMIN", "RECEPTION", "DOCTOR", "NURSE", "PHARMACIST", "LAB_TECH", "BILLING_CLERK"], icon: UserCheck },
  { href: "/admissions", label: "IPD Admissions", roles: ["ADMIN", "RECEPTION", "DOCTOR", "NURSE", "LAB_TECH", "BILLING_CLERK"], icon: Hospital },
  { href: "/wards", label: "Wards & Beds", roles: ["ADMIN", "RECEPTION", "NURSE"], icon: BedDouble },
  { href: "/operations", label: "OT, Blood & Ambulance", roles: ["ADMIN", "RECEPTION", "DOCTOR", "NURSE"], icon: Siren },
  { href: "/operations/observability", label: "Telemetry & Codes", roles: ALL_USER_ROLES, icon: FileCode2 },
  { href: "/billing", label: "Billing & Payments", roles: ["ADMIN", "RECEPTION", "BILLING_CLERK"], icon: ReceiptIndianRupee },
  { href: "/billing/masters", label: "Tariffs & TPA", roles: ["ADMIN", "RECEPTION", "BILLING_CLERK"], icon: Coins },
  { href: "/affordability", label: "Affordability & Generics", roles: ["ADMIN", "RECEPTION", "BILLING_CLERK", "DOCTOR", "NURSE", "PHARMACIST"], icon: HandCoins },
  { href: "/discharges", label: "Discharges", roles: ["ADMIN", "RECEPTION"], icon: ClipboardCheck },
  { href: "/reports", label: "Reports", roles: ["ADMIN", "RECEPTION", "BILLING_CLERK"], icon: FileBarChart2 },
  { href: "/doctors", label: "Doctors", roles: ["ADMIN"], icon: FileText },
  { href: "/users", label: "Users", roles: ["ADMIN"], icon: UserCog },
  { href: "/privacy-requests", label: "DPDP & Break-Glass", roles: ["ADMIN", "PRIVACY_OFFICER", "DOCTOR"], icon: ShieldAlert },
  { href: "/audit-logs", label: "Audit Logs", roles: ["ADMIN", "PRIVACY_OFFICER"], icon: ShieldAlert },
  { href: "/settings/abdm", label: "ABDM / FHIR Sandbox", roles: ["ADMIN", "DOCTOR"], icon: FileCode2 },
  { href: "/settings/security", label: "Security (MFA)", roles: ALL_USER_ROLES, icon: KeyRound },
];

const FACILITY_BROADCAST_CHANNEL = "himss-facility-context";
const STAFF_LANG_STORAGE_KEY = "himss-staff-lang";
const STAFF_LANG_EVENT = "himss-staff-lang-change";

function subscribeStaffLang(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const handler = () => onStoreChange();
  window.addEventListener("storage", handler);
  window.addEventListener(STAFF_LANG_EVENT, handler);
  return () => {
    window.removeEventListener("storage", handler);
    window.removeEventListener(STAFF_LANG_EVENT, handler);
  };
}

function getStaffLangSnapshot(): StaffLang {
  try {
    const saved = window.localStorage.getItem(STAFF_LANG_STORAGE_KEY) as StaffLang | null;
    return saved && STAFF_LANG_ORDER.includes(saved) ? saved : "EN";
  } catch {
    return "EN";
  }
}

export function AppShell({
  user,
  facilities = [],
  children,
}: {
  user: AuthenticatedUser;
  facilities?: DashboardFacility[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const staffLang = useSyncExternalStore<StaffLang>(
    subscribeStaffLang,
    getStaffLangSnapshot,
    () => "EN"
  );
  const [switchingFacility, setSwitchingFacility] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [staleFacilityBanner, setStaleFacilityBanner] = useState<string | null>(null);

  const activeFacility = facilities.find((f) => f.facilityId === user.facilityId);
  const tabFacilityId = user.facilityId ?? "";
  const tabInstanceIdRef = useRef<string>("");

  // Track 3 / T3.4: Install the facility-header fetch interceptor synchronously during
  // parent render (via lazy useState initializer) BEFORE React renders or runs any child
  // useLayoutEffect / useEffect — avoiding child-before-parent effect ordering races.
  useState(() => {
    if (typeof window !== "undefined" && tabFacilityId) {
      ensureFacilityFetchInstalled(tabFacilityId);
    }
    return true;
  });

  function toggleStaffLang() {
    const idx = STAFF_LANG_ORDER.indexOf(staffLang);
    const next: StaffLang = STAFF_LANG_ORDER[(idx + 1) % STAFF_LANG_ORDER.length];
    try {
      window.localStorage.setItem(STAFF_LANG_STORAGE_KEY, next);
      window.dispatchEvent(new Event(STAFF_LANG_EVENT));
    } catch {
      // ignore storage errors
    }
  }

  useEffect(() => {
    if (!tabFacilityId) return;
    if (!tabInstanceIdRef.current) {
      tabInstanceIdRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `tab_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    }
    const tabInstanceId = tabInstanceIdRef.current;

    // BroadcastChannel is strictly a UX notification for sibling tabs — NEVER an authorization boundary.
    // Authoritative enforcement happens server-side in src/proxy.ts via X-Expected-Facility-Id.
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel(FACILITY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (event: MessageEvent<unknown>) => {
        const msg = event.data as {
          type?: string;
          facilityId?: string;
          facilityLabel?: string;
          senderTabId?: string;
        } | null;
        if (
          msg?.type === "FACILITY_CHANGED" &&
          msg.senderTabId !== tabInstanceId &&
          typeof msg.facilityId === "string" &&
          msg.facilityId !== tabFacilityId
        ) {
          setStaleFacilityBanner(
            msg.facilityLabel
              ? `Active facility was switched to ${msg.facilityLabel} in another tab.`
              : "Active facility was changed in another tab."
          );
        }
      };
    }

    const unregisterFetch = registerFacilityFetchMount(tabFacilityId);
    const unsubscribeStale = subscribeFacilityContextChanged((message) => {
      setStaleFacilityBanner(message);
    });

    return () => {
      unsubscribeStale();
      unregisterFetch();
      channel?.close();
    };
  }, [tabFacilityId]);

  async function handleFacilityChange(nextFacilityId: string) {
    if (!nextFacilityId || nextFacilityId === user.facilityId) return;
    setSwitchingFacility(true);
    setSwitchError(null);
    try {
      const res = await fetch("/api/auth/switch-facility", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facilityId: nextFacilityId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message ?? "Failed to switch facility");
      }
      if (typeof BroadcastChannel !== "undefined") {
        const targetMeta = facilities.find((f) => f.facilityId === nextFacilityId);
        const bc = new BroadcastChannel(FACILITY_BROADCAST_CHANNEL);
        bc.postMessage({
          type: "FACILITY_CHANGED",
          senderTabId: tabInstanceIdRef.current,
          facilityId: nextFacilityId,
          facilityLabel: targetMeta
            ? `${targetMeta.facilityCode} · ${targetMeta.facilityName}`
            : undefined,
        });
        bc.close();
      }
      // Hard navigation intentionally clears all client memory/caches across the tenant boundary.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/dashboard");
    } catch (err) {
      setSwitchError(err instanceof Error ? err.message : "Failed to switch facility");
    } finally {
      setSwitchingFacility(false);
    }
  }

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
            <span className={compact ? "sr-only" : undefined}>
              {staffNavLabel(staffLang, item.href, item.label)}
            </span>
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
            title={APP_BRAND_NAME}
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
            <p className="text-sm font-bold text-slate-900">{APP_BRAND_NAME}</p>
            <p className="text-[11px] text-slate-600">REALITY FIRST Prototype</p>
          </div>
        </div>
        {renderLinks(false)}
        <div className="space-y-1.5 border-t border-slate-200 p-3 text-[11px] text-slate-600">
          <p className="leading-snug">{NON_AFFILIATION_NOTICE}</p>
          <p className="flex flex-wrap gap-x-2">
            <Link href="/transparency" className="font-semibold text-teal-800 underline">
              Reality Ledger
            </Link>
            <Link href="/known-limitations" className="font-semibold text-teal-800 underline">
              Limitations
            </Link>
          </p>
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
                  {APP_BRAND_NAME}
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
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:gap-3 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="shrink-0 rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 md:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="hidden shrink-0 rounded bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900 ring-1 ring-amber-200 lg:inline-flex">
              DEMO Workspace • Unvalidated Synthetic Prototype
            </span>
            {facilities.length > 1 ? (
              <div className="flex min-w-0 items-center gap-1.5">
                <Building2 className="h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
                <label htmlFor="active-facility-select" className="sr-only">
                  Active facility
                </label>
                <select
                  id="active-facility-select"
                  value={user.facilityId ?? ""}
                  disabled={switchingFacility}
                  onChange={(e) => void handleFacilityChange(e.target.value)}
                  className="w-full min-w-0 max-w-[110px] rounded-md border border-slate-300 bg-white px-1.5 py-1 text-xs font-medium text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-500/30 sm:max-w-[240px] sm:px-2"
                >
                  {facilities.map((fac) => (
                    <option key={fac.facilityId} value={fac.facilityId}>
                      {fac.facilityCode} · {fac.facilityName}
                    </option>
                  ))}
                </select>
                {switchError && (
                  <span role="alert" className="truncate text-xs font-medium text-red-700">
                    {switchError}
                  </span>
                )}
              </div>
            ) : activeFacility ? (
              <span
                className="inline-flex min-w-0 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 sm:gap-1.5"
                title={`${activeFacility.organizationName} (${activeFacility.timezone})`}
              >
                <Building2 className="h-3.5 w-3.5 shrink-0 text-teal-700" aria-hidden="true" />
                <span className="truncate sm:hidden">{activeFacility.facilityCode}</span>
                <span className="hidden max-w-[220px] truncate sm:inline">
                  {activeFacility.facilityCode} · {activeFacility.facilityName}
                </span>
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium text-slate-900">{user.name}</p>
              <p className="text-xs text-slate-500">{user.email}</p>
            </div>
            <StatusBadge status={user.role} />
            <button
              type="button"
              onClick={toggleStaffLang}
              aria-label="Toggle navigation language English / Hindi"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Globe className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              {STAFF_LANG_BADGE[staffLang]}
            </button>
            <LogoutButton />
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-7xl flex-1 space-y-4 p-4 focus:outline-none sm:p-6"
        >
          <PathContextualWarning pathname={pathname} />
          {staleFacilityBanner && (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
            >
              <span>
                {staleFacilityBanner} Reload before making edits to prevent updating the wrong
                facility.
              </span>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="shrink-0 rounded-md bg-amber-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-900"
              >
                Reload Page
              </button>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
