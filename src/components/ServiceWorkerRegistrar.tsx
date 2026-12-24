"use client";

import { useEffect } from "react";

/**
 * Registers the strictly zero-PHI app-shell-only service worker (`/sw.js`, ADR-033).
 * Skips registration on non-HTTPS origins other than localhost so local/test runs stay clean.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }
    const isLocalhost =
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1";
    if (window.location.protocol !== "https:" && !isLocalhost) {
      return;
    }
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Non-fatal: LAN-first online workflow operates identically without SW caching.
    });
  }, []);

  return null;
}
