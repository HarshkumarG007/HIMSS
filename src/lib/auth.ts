import { cache } from "react";
import { cookies } from "next/headers";
import type { UserRole } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { unauthorized } from "./errors";
import {
  assertAuthenticated,
  assertPermission,
  assertRole,
  type AuthenticatedUser,
  type Permission,
} from "./rbac";
import {
  HOST_SESSION_COOKIE_NAME,
  JWT_AUDIENCE,
  JWT_ISSUER,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  getJwtSecretKey,
  readSessionCookieToken,
  resolveSessionCookieConfig,
  signSessionToken,
  verifySessionToken,
  type SessionCookieRequestHint,
  type SessionPayload,
} from "./session-token";

export {
  HOST_SESSION_COOKIE_NAME,
  JWT_AUDIENCE,
  JWT_ISSUER,
  SESSION_COOKIE_NAME,
  getJwtSecretKey,
  readSessionCookieToken,
  resolveSessionCookieConfig,
  signSessionToken,
  verifySessionToken,
  type SessionCookieRequestHint,
  type SessionPayload,
};

export async function setSessionCookie(
  token: string,
  reqOrHeaders?:
    | SessionCookieRequestHint
    | { get(name: string): string | null }
    | null
) {
  const cookieStore = await cookies();
  const cfg = resolveSessionCookieConfig(reqOrHeaders);
  cookieStore.set(cfg.name, token, {
    httpOnly: cfg.httpOnly,
    sameSite: cfg.sameSite,
    path: cfg.path,
    secure: cfg.secure,
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.set(HOST_SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: true,
    maxAge: 0,
  });
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: false,
    maxAge: 0,
  });
}

const loadVerifiedUser = cache(async (token: string): Promise<AuthenticatedUser | null> => {
  const payload = await verifySessionToken(token);
  if (!payload) {
    return null;
  }

  const includeDoctorProfile = payload.role === "DOCTOR";
  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      active: true,
      sessionVersion: true,
      ...(includeDoctorProfile ? { doctorProfile: { select: { id: true } } } : {}),
    },
  });

  if (!user || !user.active || user.role !== payload.role) {
    return null;
  }

  const dbSessionVer = user.sessionVersion ?? 1;
  if ((payload.ver ?? 1) !== dbSessionVer) {
    return null;
  }

  const doctorId =
    includeDoctorProfile && "doctorProfile" in user
      ? ((user as { doctorProfile?: { id: string } | null }).doctorProfile?.id ?? null)
      : null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    doctorId,
  };
});

export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  const cookieStore = await cookies();
  const token = readSessionCookieToken(cookieStore);
  if (!token) {
    return null;
  }
  return loadVerifiedUser(token);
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
