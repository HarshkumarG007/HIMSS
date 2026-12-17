import { SignJWT, jwtVerify } from "jose";

/** Runtime role union kept independent of `@prisma/client` so edge/proxy traces stay Prisma-free. */
export type SessionRole = "ADMIN" | "RECEPTION" | "DOCTOR";

export const SESSION_COOKIE_NAME = "hims_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours
export const JWT_ISSUER = "himss-portal";
export const JWT_AUDIENCE = "himss-web";

let warnedShortSecret = false;

export interface SessionPayload {
  sub: string;
  role: SessionRole;
  name: string;
  ver?: number;
}

/** Resolves the HS256 JWT signing key from `AUTH_SECRET` with production length safeguards. */
export function getJwtSecretKey(): Uint8Array {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET environment variable must be configured");
    }
    return new TextEncoder().encode("hims-local-dev-only-secret-change-me");
  }
  if (secret.length < 16) {
    throw new Error("AUTH_SECRET must be at least 16 characters long");
  }
  if (
    process.env.NODE_ENV === "production" &&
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
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    if (
      typeof payload.sub !== "string" ||
      typeof payload.role !== "string" ||
      typeof payload.name !== "string"
    ) {
      return null;
    }
    return {
      sub: payload.sub,
      role: payload.role as SessionRole,
      name: payload.name,
      ver: typeof payload.ver === "number" ? payload.ver : 1,
    };
  } catch {
    return null;
  }
}
