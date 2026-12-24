import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ensureFacilityFetchInstalled,
  facilityFetch,
  getActiveExpectedFacilityId,
  registerFacilityFetchMount,
  resetFacilityFetchForTests,
  subscribeFacilityContextChanged,
} from "@/lib/facility-fetch";

interface StubWindow {
  location: { origin: string };
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

function installStubWindow(
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
): StubWindow {
  const win: StubWindow = {
    location: { origin: "https://himss.example.test" },
    fetch: fetchImpl,
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: win,
  });
  return win;
}

describe("Track 3 / T3.4 — facility-fetch synchronous mount interceptor & header contract", () => {
  afterEach(() => {
    resetFacilityFetchForTests();
    vi.restoreAllMocks();
    vi.resetModules();
    Reflect.deleteProperty(globalThis, "window");
  });

  it("attaches X-Expected-Facility-Id on the very first child mount-time mutation BEFORE any parent effect runs", async () => {
    const capturedHeaders: Array<{ url: string; method: string; header: string | null }> = [];
    const baseFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      capturedHeaders.push({
        url: typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
        method: init?.method ?? (input instanceof Request ? input.method : "GET"),
        header: headers.get("x-expected-facility-id"),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const win = installStubWindow(baseFetch);

    // Execute AppShell directly with mocked React hooks to prove installation happens
    // inside the lazy useState initializer (render phase) strictly BEFORE any child
    // useLayoutEffect or useEffect callback runs.
    const events: string[] = [];
    const pendingLayoutEffects: Array<() => void> = [];
    const pendingEffects: Array<() => void> = [];

    vi.doMock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      return {
        ...actual,
        useState: <T,>(init: T | (() => T)) => {
          const val = typeof init === "function" ? (init as () => T)() : init;
          events.push("parent:useState");
          return [val, vi.fn()] as const;
        },
        useRef: <T,>(val: T) => ({ current: val }),
        useLayoutEffect: (cb: () => void) => {
          pendingLayoutEffects.push(cb);
        },
        useEffect: (cb: () => void) => {
          pendingEffects.push(cb);
        },
        useSyncExternalStore: <T,>(
          _subscribe: (onStoreChange: () => void) => () => void,
          getSnapshot: () => T,
          getServerSnapshot?: () => T
        ) => (getServerSnapshot ? getServerSnapshot() : getSnapshot()),
      };
    });

    const { AppShell } = await import("@/components/AppShell");
    AppShell({
      user: {
        id: "u_t34",
        name: "Dr. Mount",
        email: "mount@hims.test",
        role: "DOCTOR",
        active: true,
        organizationId: "org_t34",
        facilityId: "fac_mount_1",
      },
      facilities: [],
      children: null,
    });

    // Simulate child useLayoutEffect firing BEFORE parent useEffect / useLayoutEffect
    events.push("child:useLayoutEffect");
    await win.fetch("/api/patients", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: "Child First Mount" }),
    });

    expect(events[0]).toBe("parent:useState");
    expect(getActiveExpectedFacilityId()).toBe("fac_mount_1");
    expect(capturedHeaders).toHaveLength(1);
    expect(capturedHeaders[0]).toEqual({
      url: "/api/patients",
      method: "POST",
      header: "fac_mount_1",
    });

    // Parent must NOT rely on useLayoutEffect to patch window.fetch
    expect(pendingLayoutEffects).toHaveLength(0);
    expect(pendingEffects.length).toBeGreaterThanOrEqual(1);
  });

  it("handles Request/URL inputs, skips exempt/GET/cross-origin requests, preserves caller header, and emits 409 stale events", async () => {
    const seen: Array<{ header: string | null }> = [];
    const baseFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      seen.push({ header: headers.get("x-expected-facility-id") });
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/stale")) {
        return new Response(
          JSON.stringify({ error: { code: "FACILITY_CONTEXT_CHANGED", message: "Facility switched elsewhere." } }),
          { status: 409, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 200 });
    });
    const win = installStubWindow(baseFetch);
    ensureFacilityFetchInstalled("fac_alpha");

    const staleMessages: string[] = [];
    const unsub = subscribeFacilityContextChanged((msg) => staleMessages.push(msg));

    await facilityFetch(new URL("https://himss.example.test/api/appointments"), { method: "PATCH" });
    await facilityFetch(new Request("https://himss.example.test/api/billing", { method: "POST" }));
    await win.fetch("/api/patients", { method: "POST", headers: { "X-Expected-Facility-Id": "fac_explicit" } });
    await win.fetch("/api/patients", { method: "GET" });
    await win.fetch("/api/auth/switch-facility", { method: "POST" });
    await win.fetch("/api/public/slots", { method: "POST" });
    await win.fetch("/api/kiosk/checkin", { method: "POST" });
    await win.fetch("/api/cron/waitlist-expire", { method: "POST" });
    await win.fetch("https://other-origin.example/api/patients", { method: "POST" });
    await win.fetch("/api/stale", { method: "DELETE" });

    unsub();

    expect(seen.map((s) => s.header)).toEqual([
      "fac_alpha",
      "fac_alpha",
      "fac_explicit",
      null,
      null,
      null,
      null,
      null,
      null,
      "fac_alpha",
    ]);
    expect(staleMessages).toEqual(["Facility switched elsewhere."]);
  });

  it("uses ref-counted mount registration so StrictMode unmount/remount never drops the wrapper prematurely", () => {
    const baseFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    const win = installStubWindow(baseFetch);

    const unmount1 = registerFacilityFetchMount("fac_sr");
    const wrapped = win.fetch;
    const unmount2 = registerFacilityFetchMount("fac_sr");
    expect(win.fetch).toBe(wrapped);

    unmount1();
    expect(win.fetch).toBe(wrapped);
    expect(getActiveExpectedFacilityId()).toBe("fac_sr");

    unmount2();
    expect(win.fetch).not.toBe(wrapped);
    expect(getActiveExpectedFacilityId()).toBeNull();
  });

  it("AppShell source never relies on useLayoutEffect and privilege-separation.sql guards user_has_other_facility_membership", () => {
    const shell = fs.readFileSync(path.join(process.cwd(), "src/components/AppShell.tsx"), "utf8");
    expect(shell).not.toMatch(/\buseLayoutEffect\s*\(|import\s*\{[^}]*\buseLayoutEffect\b/);
    expect(shell).toContain("ensureFacilityFetchInstalled(tabFacilityId)");
    expect(shell).toContain("registerFacilityFetchMount(tabFacilityId)");

    const sql = fs.readFileSync(path.join(process.cwd(), "prisma/sql/privilege-separation.sql"), "utf8");
    expect(sql).toContain("public.user_has_other_facility_membership(text)");
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.user_has_other_facility_membership(text) FROM PUBLIC, "hims_audit_reader"'
    );
    expect(sql).toContain(
      'GRANT EXECUTE ON FUNCTION public.user_has_other_facility_membership(text) TO "hims_app"'
    );
  });
});
