/**
 * Centralized facility-context fetch interceptor and explicit fetch helper (Track 3 / T3.4).
 *
 * Security model:
 * - Client-supplied `X-Expected-Facility-Id` is NEVER an authorization boundary; it is strictly
 *   asserted server-side in `src/proxy.ts` against the authenticated session JWT's `facId`.
 * - Installing the interceptor synchronously before React mounts children guarantees that even
 *   the very first child `useLayoutEffect` or `useEffect` mutation carries the active tab's
 *   facility header (avoiding React's bottom-up child-before-parent effect order).
 */

const MUTATING_HTTP_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const CLIENT_FACILITY_HEADER_EXEMPT = new Set([
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/switch-facility",
  "/api/auth/facilities",
  "/api/auth/mfa/challenge",
  "/api/auth/password-reset/request",
  "/api/auth/password-reset/confirm",
]);

type StaleFacilityListener = (message: string) => void;

let activeFacilityId: string | null = null;
let originalFetchRef: typeof window.fetch | null = null;
let mountRefCount = 0;
let isInstalled = false;
const staleListeners = new Set<StaleFacilityListener>();

export function resolveApiMutationTarget(
  input: RequestInfo | URL,
  init?: RequestInit
): { isTarget: boolean; method: string } {
  const rawMethod =
    init?.method ?? (input instanceof Request ? input.method : "GET");
  const method = rawMethod.toUpperCase();
  if (!MUTATING_HTTP_METHODS.has(method)) {
    return { isTarget: false, method };
  }
  if (typeof window === "undefined") {
    return { isTarget: false, method };
  }
  const rawUrl =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.origin !== window.location.origin) {
      return { isTarget: false, method };
    }
    if (!parsed.pathname.startsWith("/api/")) {
      return { isTarget: false, method };
    }
    if (
      CLIENT_FACILITY_HEADER_EXEMPT.has(parsed.pathname) ||
      parsed.pathname.startsWith("/api/public/") ||
      parsed.pathname.startsWith("/api/kiosk/") ||
      parsed.pathname.startsWith("/api/cron/")
    ) {
      return { isTarget: false, method };
    }
    return { isTarget: true, method };
  } catch {
    return { isTarget: false, method };
  }
}

function notifyStaleListeners(message: string): void {
  for (const listener of staleListeners) {
    listener(message);
  }
}

function applyFacilityHeader(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  facilityId: string | null
): RequestInit | undefined {
  if (!facilityId) return init;
  const target = resolveApiMutationTarget(input, init);
  if (!target.isTarget) return init;

  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined)
  );
  if (!headers.has("x-expected-facility-id")) {
    headers.set("X-Expected-Facility-Id", facilityId);
  }
  return { ...init, headers };
}

async function handlePotentialStaleResponse(response: Response): Promise<Response> {
  if (response.status === 409) {
    const payload = (await response
      .clone()
      .json()
      .catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    if (payload?.error?.code === "FACILITY_CONTEXT_CHANGED") {
      notifyStaleListeners(
        payload.error.message ??
          "Active facility changed in another tab or session. Reload this page and retry."
      );
    }
  }
  return response;
}

/**
 * Installs the module-level `window.fetch` wrapper synchronously and updates the active
 * facility id. Safe to call repeatedly before React mounts children.
 */
export function ensureFacilityFetchInstalled(facilityId: string | null): void {
  if (typeof window === "undefined") return;
  if (facilityId) {
    activeFacilityId = facilityId;
  }
  if (isInstalled) return;
  if (typeof window.fetch !== "function") return;

  originalFetchRef = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const baseFetch = originalFetchRef!;
    const nextInit = applyFacilityHeader(input, init, activeFacilityId);
    const response = await baseFetch(input, nextInit);
    return handlePotentialStaleResponse(response);
  };
  isInstalled = true;
}

/**
 * Ref-counted mount registration used in `AppShell`'s effect cleanup so React StrictMode
 * double-mounts never unwrap `window.fetch` while a dashboard shell remains active.
 */
export function registerFacilityFetchMount(facilityId: string): () => void {
  if (typeof window === "undefined") return () => {};
  ensureFacilityFetchInstalled(facilityId);
  mountRefCount += 1;
  return () => {
    mountRefCount = Math.max(0, mountRefCount - 1);
    if (mountRefCount === 0 && isInstalled && originalFetchRef) {
      window.fetch = originalFetchRef;
      originalFetchRef = null;
      isInstalled = false;
      activeFacilityId = null;
    }
  };
}

export function subscribeFacilityContextChanged(
  listener: StaleFacilityListener
): () => void {
  staleListeners.add(listener);
  return () => {
    staleListeners.delete(listener);
  };
}

/**
 * Centralized facility-aware fetch helper for explicit callers.
 */
export async function facilityFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  if (typeof window !== "undefined") {
    ensureFacilityFetchInstalled(activeFacilityId);
    return window.fetch(input, init);
  }
  return fetch(input, init);
}

export function getActiveExpectedFacilityId(): string | null {
  return activeFacilityId;
}

/** Test-only cleanup helper; restores `window.fetch` and clears listener state. */
export function resetFacilityFetchForTests(): void {
  if (typeof window !== "undefined" && isInstalled && originalFetchRef) {
    window.fetch = originalFetchRef;
  }
  originalFetchRef = null;
  isInstalled = false;
  mountRefCount = 0;
  activeFacilityId = null;
  staleListeners.clear();
}
