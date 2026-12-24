import { SignJWT, jwtVerify } from "jose";

/** Runtime role union kept independent of `@prisma/client` so edge/proxy traces stay Prisma-free. */
export const SESSION_ROLES = [
  "ADMIN",
  "RECEPTION",
  "DOCTOR",
  "NURSE",
  "PHARMACIST",
  "LAB_TECH",
  "BILLING_CLERK",
  "PRIVACY_OFFICER",
] as const;

export type SessionRole = (typeof SESSION_ROLES)[number];

const SESSION_ROLE_SET = new Set<string>(SESSION_ROLES);

export const HOST_SESSION_COOKIE_NAME = "__Host-hims_session";
export const SESSION_COOKIE_NAME = "hims_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours
export const JWT_ISSUER = "himss-portal";
export const JWT_AUDIENCE = "himss-web";

export interface SessionCookieRequestHint {
  headers?: { get(name: string): string | null } | null;
  url?: string;
  nextUrl?: { protocol?: string } | null;
}

export function isSecureSessionRequest(
  reqOrHeaders?:
    | SessionCookieRequestHint
    | { get(name: string): string | null }
    | null
): boolean {
  if (process.env.COOKIE_SECURE === "true") {
    return true;
  }
  if (process.env.COOKIE_SECURE === "false") {
    return false;
  }
  // Phase 17.3-D: Default COOKIE_SECURE=true in production unless explicitly opted out
  // via COOKIE_SECURE=false for loopback/CI HTTP verification.
  if (process.env.NODE_ENV === "production") {
    return true;
  }
  if (!reqOrHeaders) {
    return false;
  }
  const headers =
    "get" in reqOrHeaders && typeof reqOrHeaders.get === "function"
      ? reqOrHeaders
      : "headers" in reqOrHeaders
        ? reqOrHeaders.headers
        : null;
  const forwardedProto = headers
    ?.get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto) {
    return forwardedProto === "https";
  }
  if ("nextUrl" in reqOrHeaders && reqOrHeaders.nextUrl?.protocol) {
    return reqOrHeaders.nextUrl.protocol === "https:";
  }
  if ("url" in reqOrHeaders && typeof reqOrHeaders.url === "string") {
    try {
      return new URL(reqOrHeaders.url).protocol === "https:";
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Emits `__Host-hims_session` + `Secure` strictly on HTTPS / `COOKIE_SECURE=true`
 * (never setting `Domain`), falling back to `hims_session` on plain HTTP (loopback/LAN/CI).
 */
export function resolveSessionCookieConfig(
  reqOrHeaders?:
    | SessionCookieRequestHint
    | { get(name: string): string | null }
    | null
): {
  name: string;
  httpOnly: true;
  sameSite: "lax";
  path: "/";
  secure: boolean;
} {
  const secure = isSecureSessionRequest(reqOrHeaders);
  return {
    name: secure ? HOST_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
  };
}

export function readSessionCookieToken(cookies: {
  get(name: string): { value: string } | undefined;
}): string | undefined {
  const hostVal = cookies.get(HOST_SESSION_COOKIE_NAME)?.value;
  if (hostVal) return hostVal;
  // In strict secure production mode, refuse unprefixed shadow cookies.
  if (
    process.env.COOKIE_SECURE === "true" ||
    (process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false")
  ) {
    return undefined;
  }
  return cookies.get(SESSION_COOKIE_NAME)?.value;
}

let warnedShortSecret = false;

export interface SessionPayload {
  sub: string;
  role: SessionRole;
  name: string;
  ver?: number;
  orgId?: string;
  facId?: string;
  mfa?: boolean;
}

/** Resolves the HS256 JWT signing key from `AUTH_SECRET` with fail-closed production length enforcement (F-06). */
export function getJwtSecretKey(): Uint8Array {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET environment variable must be configured");
    }
    return new TextEncoder().encode("hims-local-dev-only-secret-change-me");
  }
  if (process.env.NODE_ENV === "production" && secret.length < 32) {
    throw new Error("AUTH_SECRET must be at least 32 characters long in production");
  }
  if (secret.length < 16) {
    throw new Error("AUTH_SECRET must be at least 16 characters long");
  }
  if (
    process.env.NODE_ENV !== "production" &&
    secret.length < 32 &&
    !warnedShortSecret
  ) {
    warnedShortSecret = true;
    console.warn(
      "[AUTH_CONFIG] AUTH_SECRET is shorter than recommended 32 characters; rotate to 32+ chars."
    );
  }
  return new TextEncoder().encode(secret);
}

/** Signs an 8-hour HS256 session JWT for an authenticated HIMSS user. */
export async function signSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({
    role: payload.role,
    name: payload.name,
    ver: payload.ver ?? 1,
    ...(payload.orgId ? { orgId: payload.orgId } : {}),
    ...(payload.facId ? { facId: payload.facId } : {}),
    ...(payload.mfa ? { mfa: true } : {}),
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(getJwtSecretKey());
}

/** Verifies session JWT signature, issuer, audience, and required claim types without DB access. */
export async function verifySessionToken(
  token: string
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretKey(), {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    if (
      typeof payload.sub !== "string" ||
      typeof payload.role !== "string" ||
      !SESSION_ROLE_SET.has(payload.role) ||
      typeof payload.name !== "string"
    ) {
      return null;
    }
    if (
      payload.ver !== undefined &&
      (typeof payload.ver !== "number" || !Number.isInteger(payload.ver) || payload.ver < 1)
    ) {
      return null;
    }
    return {
      sub: payload.sub,
      role: payload.role as SessionRole,
      name: payload.name,
      ver: typeof payload.ver === "number" ? payload.ver : 1,
      ...(typeof payload.orgId === "string" ? { orgId: payload.orgId } : {}),
      ...(typeof payload.facId === "string" ? { facId: payload.facId } : {}),
      ...(payload.mfa === true ? { mfa: true } : {}),
    };
  } catch {
    return null;
  }
}
