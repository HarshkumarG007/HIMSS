import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";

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
];

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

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
        { status: 403 }
      );
    }
    return NextResponse.next();
  }

  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await verifySessionToken(token) : null;

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  if (isProtected && !session) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (pathname === "/login" && session) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
