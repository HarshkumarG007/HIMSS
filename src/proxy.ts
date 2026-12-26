import { NextResponse, type NextRequest } from "next/server";
import { readSessionCookieToken, verifySessionToken } from "@/lib/session-token";
import {
  PROTOTYPE_MODE_HEADER,
  PROTOTYPE_MODE_HEADER_VALUE,
} from "@/lib/reality/demo-enforcement";

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/patients",
  "/appointments",
  "/consultations",
  "/doctors",
  "/wards",
  "/admissions",
  "/billing",
  "/discharges",
  "/reports",
  "/users",
  "/audit-logs",
  "/scheduling",
  "/waitlist",
  "/settings",
  "/hic",
  "/print",
  "/pharmacy",
  "/lab",
  "/operations",
  "/telemedicine",
  "/portal",
  "/clinical",
  "/field-drafts",
  "/privacy-requests",
  "/ai-studio",
  "/follow-ups",
  "/continuity",
  "/affordability",
  "/ecosystem",
];

// `/queue` is the protected Staff Queue Command Center, whereas `/queue/[code]` is the public zero-PII tracker.
const PROTECTED_EXACT = new Set(["/queue"]);

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const FACILITY_ASSERTION_EXEMPT_EXACT = new Set([
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/switch-facility",
  "/api/auth/facilities",
  "/api/auth/mfa/challenge",
  "/api/auth/password-reset/request",
  "/api/auth/password-reset/confirm",
  "/api/health",
]);

const FACILITY_ASSERTION_EXEMPT_PREFIXES = [
  "/api/public/",
  "/api/kiosk/",
  "/api/cron/",
  "/api/platform/",
];

function isFacilityAssertionExempt(pathname: string): boolean {
  if (FACILITY_ASSERTION_EXEMPT_EXACT.has(pathname)) return true;
  return FACILITY_ASSERTION_EXEMPT_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export const API_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join("; ");

export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export function buildPageContentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

function getConfiguredAllowedOrigins(): Set<string> | null {
  const raw = process.env.APP_ORIGIN?.trim();
  if (!raw) return null;
  const origins = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed entries; empty set fails closed when APP_ORIGIN is set.
    }
  }
  return origins;
}

function isTrustedForwardedHostPlatform(): boolean {
  return (
    process.env.VERCEL === "1" ||
    process.env.TRUST_PROXY_PLATFORM === "vercel" ||
    process.env.TRUST_X_FORWARDED_HOST === "true"
  );
}

function isSameOrigin(request: NextRequest): boolean {
  const allowedOrigins = getConfiguredAllowedOrigins();
  const hostHeader = request.headers.get("host");
  const trustedForwardedHost = isTrustedForwardedHostPlatform()
    ? request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || null
    : null;
  const expectedHost = trustedForwardedHost ?? hostHeader;
  const forwardedProto = isTrustedForwardedHostPlatform()
    ? request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase() || null
    : null;
  const expectedProtocol =
    forwardedProto === "https" || forwardedProto === "http"
      ? `${forwardedProto}:`
      : request.nextUrl?.protocol || "http:";
  const derivedExpectedOrigin = expectedHost ? `${expectedProtocol}//${expectedHost}` : null;

  const isAllowedOrigin = (candidateOrigin: string): boolean => {
    if (allowedOrigins !== null) {
      return allowedOrigins.has(candidateOrigin);
    }
    if (!derivedExpectedOrigin) return false;
    return candidateOrigin === derivedExpectedOrigin;
  };

  const originHeader = request.headers.get("origin");
  if (originHeader) {
    if (originHeader.trim().toLowerCase() === "null") {
      return false;
    }
    try {
      return isAllowedOrigin(new URL(originHeader).origin);
    } catch {
      return false;
    }
  }

  // Browser cross-site requests omitting Origin still carry Sec-Fetch-Site or Referer
  const secFetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (secFetchSite === "cross-site") {
    return false;
  }

  const refererHeader = request.headers.get("referer");
  if (refererHeader) {
    try {
      return isAllowedOrigin(new URL(refererHeader).origin);
    } catch {
      return false;
    }
  }

  // Optional strict browser-only enforcement when explicitly enabled
  if (process.env.REQUIRE_ORIGIN_HEADER === "true") {
    return false;
  }

  return true;
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/api/")) {
    if (MUTATING_METHODS.has(request.method) && !isSameOrigin(request)) {
      return NextResponse.json(
        {
          error: {
            code: "FORBIDDEN_ORIGIN",
            message: "Cross-origin mutating request rejected",
          },
        },
        {
          status: 403,
          headers: { "Content-Security-Policy": API_CONTENT_SECURITY_POLICY },
        }
      );
    }

    // E3-A.1: Centralized cross-tab facility assertion on all mutating session-bound API routes.
    // Client-supplied X-Expected-Facility-Id is NEVER used for authorization; it is strictly
    // asserted against the authenticated cookie JWT's active facility claim (`facId`).
    if (
      MUTATING_METHODS.has(request.method) &&
      !isFacilityAssertionExempt(pathname) &&
      request.headers.has("x-expected-facility-id")
    ) {
      const apiToken = readSessionCookieToken(request.cookies);
      const apiSession = apiToken ? await verifySessionToken(apiToken) : null;
      if (apiSession) {
        const expectedFacilityId = request.headers.get("x-expected-facility-id")?.trim() ?? "";
        if (!expectedFacilityId || expectedFacilityId !== apiSession.facId) {
          return NextResponse.json(
            {
              error: {
                code: "FACILITY_CONTEXT_CHANGED",
                message:
                  "Active facility changed in another tab or session. Reload this page and retry.",
              },
            },
            {
              status: 409,
              headers: {
                "Content-Security-Policy": API_CONTENT_SECURITY_POLICY,
                "Cache-Control": "no-store",
              },
            }
          );
        }
      }
    }
    const apiRes = NextResponse.next();
    apiRes.headers.set("Content-Security-Policy", API_CONTENT_SECURITY_POLICY);
    apiRes.headers.set(PROTOTYPE_MODE_HEADER, PROTOTYPE_MODE_HEADER_VALUE);
    return apiRes;
  }

  const token = readSessionCookieToken(request.cookies);
  const session = token ? await verifySessionToken(token) : null;

  const isProtected =
    PROTECTED_EXACT.has(pathname) ||
    PROTECTED_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    );

  const nonce = generateCspNonce();
  const csp = buildPageContentSecurityPolicy(nonce);

  if (isProtected && !session) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    const redirectRes = NextResponse.redirect(loginUrl);
    redirectRes.headers.set("Content-Security-Policy", csp);
    redirectRes.headers.set(PROTOTYPE_MODE_HEADER, PROTOTYPE_MODE_HEADER_VALUE);
    return redirectRes;
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const pageRes = NextResponse.next({
    request: { headers: requestHeaders },
  });
  pageRes.headers.set("Content-Security-Policy", csp);
  pageRes.headers.set(PROTOTYPE_MODE_HEADER, PROTOTYPE_MODE_HEADER_VALUE);
  return pageRes;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
