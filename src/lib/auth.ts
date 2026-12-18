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
  JWT_AUDIENCE,
  JWT_ISSUER,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  getJwtSecretKey,
  signSessionToken,
  verifySessionToken,
  type SessionPayload,
} from "./session-token";

export {
  JWT_AUDIENCE,
  JWT_ISSUER,
  SESSION_COOKIE_NAME,
  getJwtSecretKey,
  signSessionToken,
  verifySessionToken,
  type SessionPayload,
};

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
