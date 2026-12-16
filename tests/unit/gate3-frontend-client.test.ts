import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch, ClientApiError, isAbortError } from "@/lib/client-api";

describe("Gate 3: Frontend Client API, Auth Context & Search Cancellation", () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      // @ts-expect-error restoring undefined browser global in node test
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
    vi.useRealTimers();
  });

  it("propagates AbortController signal and identifies AbortError reliably", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBe(controller.signal);
      const abortErr = new Error("Aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    controller.abort();
    await expect(
      apiFetch("/api/patients?q=asha", { signal: controller.signal })
    ).rejects.toSatisfy((err: unknown) => isAbortError(err));

    expect(isAbortError(new Error("Network error"))).toBe(false);
    expect(isAbortError(new DOMException("Aborted", "AbortError"))).toBe(true);
  });

  it("redirects browser to /login?next=... when an API call returns 401 (revoked/expired session)", async () => {
    const assignMock = vi.fn();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          origin: "http://localhost:3000",
          pathname: "/patients",
          search: "?limit=50",
          assign: assignMock,
        },
      },
    });

    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/auth/logout") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: "Session expired" } }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(apiFetch("/api/patients")).rejects.toBeInstanceOf(ClientApiError);
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", { method: "POST" });
    expect(assignMock).toHaveBeenCalledWith(
      "http://localhost:3000/login?next=%2Fpatients%3Flimit%3D50"
    );
  });

  it("does not trigger redirect loop if already on /login when 401 occurs", async () => {
    const assignMock = vi.fn();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          origin: "http://localhost:3000",
          pathname: "/login",
          search: "",
          assign: assignMock,
        },
      },
    });

    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: "Unauthorized" } }), {
        status: 401,
      })
    ) as unknown as typeof fetch;

    await expect(apiFetch("/api/auth/login")).rejects.toMatchObject({ status: 401 });
    expect(assignMock).not.toHaveBeenCalled();
  });

  it("debounces rapid updates and clears stale timers via useDebouncedValue", async () => {
    vi.useFakeTimers();
    let stateVal = "";
    const setStateMock = vi.fn((next: string) => {
      stateVal = next;
    });
    const cleanups: Array<() => void> = [];

    vi.resetModules();
    vi.doMock("react", () => ({
      useState: (initial: unknown) => {
        stateVal = initial as string;
        return [stateVal, setStateMock];
      },
      useEffect: (cb: () => void | (() => void)) => {
        const cleanup = cb();
        if (typeof cleanup === "function") cleanups.push(cleanup);
      },
    }));

    const { useDebouncedValue } = await import("@/lib/use-debounced-value");

    // Mount initializes synchronously with initial value ("")
    expect(useDebouncedValue("", 250)).toBe("");
    cleanups.pop()?.();

    // Rapid typing clears intermediate timers so only final keystroke settles
    useDebouncedValue("a", 250);
    vi.advanceTimersByTime(100);
    cleanups.pop()?.();

    useDebouncedValue("aa", 250);
    vi.advanceTimersByTime(100);
    cleanups.pop()?.();

    useDebouncedValue("aar", 250);
    expect(setStateMock).toHaveBeenCalledTimes(0);

    vi.advanceTimersByTime(249);
    expect(setStateMock).toHaveBeenCalledTimes(0);

    vi.advanceTimersByTime(1);
    expect(setStateMock).toHaveBeenCalledTimes(1);
    expect(setStateMock).toHaveBeenCalledWith("aar");

    vi.doUnmock("react");
  });

  it("removes all client /api/auth/me roundtrips and wires AbortController + debounce on search pages", () => {
    const dashboardDir = path.join(process.cwd(), "src", "app", "(dashboard)");
    const layoutSource = fs.readFileSync(path.join(dashboardDir, "layout.tsx"), "utf8");
    expect(layoutSource).toContain("DashboardAuthProvider");

    const checkNoAuthMe = (relPath: string) => {
      const src = fs.readFileSync(path.join(dashboardDir, relPath), "utf8");
      expect(src, `Found redundant /api/auth/me in ${relPath}`).not.toContain("/api/auth/me");
      expect(src).toContain("useDashboardUser");
    };

    checkNoAuthMe("admissions/page.tsx");
    checkNoAuthMe("appointments/page.tsx");
    checkNoAuthMe("discharges/page.tsx");
    checkNoAuthMe("patients/page.tsx");
    checkNoAuthMe("patients/[id]/page.tsx");
    checkNoAuthMe("wards/page.tsx");

    for (const relPath of [
      "patients/page.tsx",
      "admissions/page.tsx",
      "billing/page.tsx",
      "reports/page.tsx",
    ]) {
      const src = fs.readFileSync(path.join(dashboardDir, relPath), "utf8");
      expect(src, `${relPath} missing useDebouncedValue`).toContain("useDebouncedValue");
      expect(src, `${relPath} missing AbortController`).toContain("new AbortController()");
      expect(src, `${relPath} missing controller.abort()`).toContain("controller.abort()");
      expect(src, `${relPath} missing isAbortError guard`).toContain("isAbortError");
    }
  });
});
