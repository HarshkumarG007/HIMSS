import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import type { UserRole } from "@prisma/client";
import { prisma } from "./prisma";
import { unauthorized } from "./errors";
import {
  assertAuthenticated,
  assertPermission,
  assertRole,
  type AuthenticatedUser,
  type Permission,
} from "./rbac";

export const SESSION_COOKIE_NAME = "hims_session";
const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours
export const JWT_ISSUER = "himss-portal";
export const JWT_AUDIENCE = "himss-web";

let warnedShortSecret = false;

interface SessionPayload {
  sub: string;
  role: UserRole;
  name: string;
  ver?: number;
}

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
      role: payload.role as UserRole,
      name: payload.name,
      ver: typeof payload.ver === "number" ? payload.ver : 1,
    };
  } catch {
    return null;
  }
}

export async function setSessionCookie(token: string) {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 0,
  });
}

export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }

  const payload = await verifySessionToken(token);
  if (!payload) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      active: true,
      sessionVersion: true,
      doctorProfile: {
        select: { id: true },
      },
    },
  });

  if (!user || !user.active) {
    return null;
  }

  const dbSessionVer = user.sessionVersion ?? 1;
  if ((payload.ver ?? 1) !== dbSessionVer) {
    return null;
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    doctorId: user.doctorProfile?.id ?? null,
  };
}

export async function requireAuth(): Promise<AuthenticatedUser> {
  const user = await getCurrentUser();
  if (!user) {
    throw unauthorized("Authentication required");
  }
  return assertAuthenticated(user);
}

export async function requireRole(
  allowedRoles: readonly UserRole[]
): Promise<AuthenticatedUser> {
  const user = await requireAuth();
  return assertRole(user, allowedRoles);
}

export async function requirePermission(
  permission: Permission
): Promise<AuthenticatedUser> {
  const user = await requireAuth();
  return assertPermission(user, permission);
}
