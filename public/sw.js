/**
 * HIMSS Portal — STRICT ZERO-PHI App-Shell-Only Service Worker (ADR-033).
 *
 * SECURITY & CLINICAL SAFETY INVARIANTS:
 *  - NEVER caches `/api/*`, mutating HTTP requests, or ANY dynamic HTML clinical page.
 *  - Caches ONLY immutable `/_next/static/*` assets plus explicit zero-PHI shell files.
 *  - Navigation requests go strictly to the network; on LAN outage, serves static `/offline.html`.
 *  - Zero IndexedDB / Cache API storage of patient data, tokens, notes, or billing records.
 */

const SHELL_CACHE_NAME = "himss-shell-v2";
const STATIC_SHELL_ALLOWLIST = [
  "/manifest.webmanifest",
  "/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/offline.html",
];

const NEVER_CACHE_PREFIXES = [
  "/api/",
  "/dashboard",
  "/patients",
  "/appointments",
  "/consultations",
  "/hic",
  "/queue",
  "/waitlist",
  "/scheduling",
  "/admissions",
  "/wards",
  "/billing",
  "/discharges",
  "/reports",
  "/doctors",
  "/users",
  "/audit-logs",
  "/settings",
  "/print",
  "/book",
  "/kiosk",
  "/display",
  "/login",
  "/forgot-password",
  "/reset-password",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE_NAME).then((cache) => cache.addAll(STATIC_SHELL_ALLOWLIST))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isSafeStaticAsset(url) {
  if (url.origin !== self.location.origin) return false;
  if (NEVER_CACHE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    return false;
  }
  return (
    STATIC_SHELL_ALLOWLIST.includes(url.pathname) ||
    url.pathname.startsWith("/_next/static/")
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Hard bypass for every API endpoint and clinical HTML route (zero PHI caching).
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match("/offline.html").then((res) => res || Response.error())
      )
    );
    return;
  }

  if (!isSafeStaticAsset(url)) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((networkResponse) => {
        if (networkResponse.status === 200 && networkResponse.type === "basic") {
          const clone = networkResponse.clone();
          event.waitUntil(
            caches.open(SHELL_CACHE_NAME).then((cache) => cache.put(request, clone))
          );
        }
        return networkResponse;
      });
    })
  );
});
