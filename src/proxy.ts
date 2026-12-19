import { NextResponse, type NextRequest } from "next/server";
import { readSessionCookieToken, verifySessionToken } from "@/lib/session-token";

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
];

// `/queue` is the protected Staff Queue Command Center, whereas `/queue/[code]` is the public zero-PII tracker.
const PROTECTED_EXACT = new Set(["/queue"]);

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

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

function isSameOrigin(request: NextRequest): boolean {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const expectedHost =
    (forwardedHost ? forwardedHost.split(",")[0]?.trim() : null) ??
    request.headers.get("host");

  const originHeader = request.headers.get("origin");
  if (originHeader) {
    if (!expectedHost) return false;
    try {
      return new URL(originHeader).host === expectedHost;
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
    if (!expectedHost) return false;
    try {
      return new URL(refererHeader).host === expectedHost;
    } catch {
      return false;
    }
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
    const apiRes = NextResponse.next();
    apiRes.headers.set("Content-Security-Policy", API_CONTENT_SECURITY_POLICY);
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
    return redirectRes;
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const pageRes = NextResponse.next({
    request: { headers: requestHeaders },
  });
  pageRes.headers.set("Content-Security-Policy", csp);
  return pageRes;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
