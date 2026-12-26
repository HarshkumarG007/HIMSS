import { createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { isSecureSessionRequest, type SessionCookieRequestHint } from "@/lib/session-token";
import { AppError, serviceUnavailable, unauthorized } from "@/lib/errors";

/**
 * Separate Cryptographic & Cookie Domain for the Non-Clinical Platform Control Plane.
 *
 * ZERO-TRUST GUARANTEES:
 *  - Distinct cookie names (`__Host-hos_platform_session` / `hos_platform_session`).
 *  - Distinct JWT issuer (`hos-platform-control-plane`) and audience (`hos-platform-admin`).
 *  - Distinct signing key derived via HKDF from `PLATFORM_SESSION_SECRET` (or domain-separated
 *    from `AUTH_SECRET` — never shares raw key material with hospital user sessions).
 *  - Short privileged TTL: 30 minutes max; step-up MFA freshness: 10 minutes max.
 *  - Hospital `ADMIN` / `DOCTOR` / staff tokens ALWAYS fail verification here.
 */

export const PLATFORM_HOST_COOKIE_NAME = "__Host-hos_platform_session";
export const PLATFORM_COOKIE_NAME = "hos_platform_session";
export const PLATFORM_JWT_ISSUER = "hos-platform-control-plane";
export const PLATFORM_JWT_AUDIENCE = "hos-platform-admin";
export const PLATFORM_SESSION_TTL_SECONDS = 30 * 60; // 30 minutes
export const PLATFORM_STEP_UP_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes

export const PLATFORM_ROLES = [
  "PLATFORM_OWNER",
  "PLATFORM_SECURITY_APPROVER",
] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export interface PlatformSessionClaims {
  sub: string;
  sid: string;
  role: PlatformRole;
  ver: number;
  jti: string;
}

export interface AuthenticatedPlatformPrincipal {
  id: string;
  sessionId: string;
  email: string;
  displayName: string;
  role: PlatformRole;
  sessionVersion: number;
  mfaEnrolled: boolean;
  passkeyCount: number;
  stepUpVerifiedAt: Date | null;
  expiresAt: Date;
}

function isStrictSecurePlatformCookieMode(): boolean {
  return (
    process.env.COOKIE_SECURE === "true" ||
    (process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false")
  );
}

function getPlatformSigningKey(): Uint8Array {
  const dedicated = process.env.PLATFORM_SESSION_SECRET?.trim();
  const hospitalBase = process.env.AUTH_SECRET?.trim();
  if (dedicated) {
    if (dedicated.length < 32) {
      throw serviceUnavailable(
        "PLATFORM_SESSION_SECRET must be at least 32 characters.",
        "PLATFORM_AUTH_MISCONFIGURED"
      );
    }
    if (hospitalBase && dedicated === hospitalBase) {
      throw serviceUnavailable(
        "PLATFORM_SESSION_SECRET must be distinct from hospital AUTH_SECRET.",
        "PLATFORM_AUTH_MISCONFIGURED"
      );
    }
    return new Uint8Array(
      hkdfSync(
        "sha256",
        Buffer.from(dedicated, "utf8"),
        Buffer.from("hos-platform-jwt-salt-v1", "utf8"),
        Buffer.from("hos-platform-control-plane-hs256", "utf8"),
        32
      )
    );
  }

  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "preview") {
    throw serviceUnavailable(
      "PLATFORM_SESSION_SECRET is required in production/preview and cannot fall back to hospital AUTH_SECRET.",
      "PLATFORM_AUTH_MISCONFIGURED"
    );
  }

  if (!hospitalBase || hospitalBase.length < 32) {
    throw serviceUnavailable(
      "Platform session signing secret is not configured.",
      "PLATFORM_AUTH_MISCONFIGURED"
    );
  }
  return new Uint8Array(
    hkdfSync(
      "sha256",
      Buffer.from(hospitalBase, "utf8"),
      Buffer.from("hos-platform-derived-salt-v1", "utf8"),
      Buffer.from("hos-platform-control-plane-hs256-never-hospital", "utf8"),
      32
    )
  );
}

export function hashPlatformToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function generateOpaquePlatformToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: hashPlatformToken(raw) };
}

export function safeEqualHex(a: string, b: string): boolean {
  if (!/^[a-f0-9]+$/i.test(a) || !/^[a-f0-9]+$/i.test(b) || a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

export async function signPlatformSessionJwt(
  claims: Omit<PlatformSessionClaims, "jti">
): Promise<string> {
  return new SignJWT({
    sid: claims.sid,
    role: claims.role,
    ver: claims.ver,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(PLATFORM_JWT_ISSUER)
    .setAudience(PLATFORM_JWT_AUDIENCE)
    .setSubject(claims.sub)
    .setJti(randomBytes(16).toString("hex"))
    .setIssuedAt()
    .setExpirationTime(`${PLATFORM_SESSION_TTL_SECONDS}s`)
    .sign(getPlatformSigningKey());
}

export async function verifyPlatformSessionJwt(
  token: string | null | undefined
): Promise<PlatformSessionClaims | null> {
  if (!token || token.length < 20) return null;
  try {
    const { payload } = await jwtVerify(token, getPlatformSigningKey(), {
      issuer: PLATFORM_JWT_ISSUER,
      audience: PLATFORM_JWT_AUDIENCE,
      algorithms: ["HS256"],
    });
    const sub = typeof payload.sub === "string" ? payload.sub : null;
    const sid = typeof payload.sid === "string" ? payload.sid : null;
    const role = typeof payload.role === "string" ? payload.role : null;
    const ver = typeof payload.ver === "number" ? payload.ver : null;
    const jti = typeof payload.jti === "string" ? payload.jti : null;
    if (
      !sub ||
      !sid ||
      !jti ||
      ver === null ||
      !Number.isInteger(ver) ||
      ver < 1 ||
      (role !== "PLATFORM_OWNER" && role !== "PLATFORM_SECURITY_APPROVER")
    ) {
      return null;
    }
    return { sub, sid, role, ver, jti };
  } catch {
    return null;
  }
}

export function getPlatformCookieName(req?: SessionCookieRequestHint | null): string {
  return isSecureSessionRequest(req) ? PLATFORM_HOST_COOKIE_NAME : PLATFORM_COOKIE_NAME;
}

export function readPlatformCookieFromHeader(
  cookieHeader: string | null | undefined
): string | null {
  if (!cookieHeader) return null;
  const names = isStrictSecurePlatformCookieMode()
    ? [PLATFORM_HOST_COOKIE_NAME]
    : [PLATFORM_HOST_COOKIE_NAME, PLATFORM_COOKIE_NAME];
  for (const name of names) {
    for (const part of cookieHeader.split(";")) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      if (part.slice(0, idx).trim() === name) {
        try {
          return decodeURIComponent(part.slice(idx + 1).trim());
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export async function setPlatformSessionCookie(
  rawToken: string,
  req?: SessionCookieRequestHint | null
) {
  const secure = isSecureSessionRequest(req);
  const store = await cookies();
  store.set(secure ? PLATFORM_HOST_COOKIE_NAME : PLATFORM_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
    maxAge: PLATFORM_SESSION_TTL_SECONDS,
  });
}

export async function clearPlatformSessionCookie() {
  const store = await cookies();
  for (const name of [PLATFORM_HOST_COOKIE_NAME, PLATFORM_COOKIE_NAME]) {
    store.set(name, "", {
      httpOnly: true,
      secure: name.startsWith("__Host-"),
      sameSite: "strict",
      path: "/",
      maxAge: 0,
    });
  }
}

export function assertStepUpFresh(principal: AuthenticatedPlatformPrincipal): void {
  if (!principal.stepUpVerifiedAt) {
    throw new AppError(
      403,
      "PLATFORM_STEP_UP_REQUIRED",
      "Step-up MFA verification is required for this privileged action."
    );
  }
  const ageMs = Date.now() - principal.stepUpVerifiedAt.getTime();
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > PLATFORM_STEP_UP_MAX_AGE_MS) {
    throw new AppError(
      403,
      "PLATFORM_STEP_UP_REQUIRED",
      "Step-up MFA verification expired; re-verify MFA to proceed."
    );
  }
}

export async function readPlatformSessionTokenFromCookies(): Promise<string | null> {
  const store = await cookies();
  const hostVal = store.get(PLATFORM_HOST_COOKIE_NAME)?.value;
  if (hostVal) return hostVal;
  // In strict secure production mode, refuse unprefixed shadow cookies (prevents cookie tossing).
  if (isStrictSecurePlatformCookieMode()) {
    return null;
  }
  return store.get(PLATFORM_COOKIE_NAME)?.value ?? null;
}

export function assertPlatformSessionClaims(
  claims: PlatformSessionClaims | null
): PlatformSessionClaims {
  if (!claims) {
    throw unauthorized("Platform owner authentication required.");
  }
  return claims;
}
