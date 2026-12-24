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

import { isValidTenantId } from "./tenant";
import { computeAdminMfaGraceStatus, isMfaRequiredRole } from "./totp";

interface SessionContextRow {
  user_id: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  session_version: number;
  organization_id: string;
  facility_id: string;
  department_id: string | null;
  doctor_id: string | null;
  mfa_enabled?: boolean;
  mfa_grace_started_at?: Date | null;
}

const loadVerifiedUser = cache(async (token: string): Promise<AuthenticatedUser | null> => {
  const payload = await verifySessionToken(token);
  if (!payload || !isValidTenantId(payload.orgId) || !isValidTenantId(payload.facId)) {
    return null;
  }

  // Prefer the narrow SECURITY DEFINER RPC in real Postgres so revoked FacilityMembership,
  // Facility, Organization, or User fails closed even under FORCE ROW LEVEL SECURITY.
  if (typeof (prisma as unknown as { $queryRaw?: unknown }).$queryRaw === "function") {
    const rows = await prisma.$queryRaw<SessionContextRow[]>`
      SELECT
        user_id, name, email, role, active, session_version,
        organization_id, facility_id, department_id, doctor_id,
        mfa_enabled, mfa_grace_started_at
      FROM public.load_session_user_context(
        ${payload.sub},
        ${payload.orgId},
        ${payload.facId}
      )
    `;
    const row = rows[0];
    if (!row || !row.active || row.role !== payload.role) {
      return null;
    }
    if ((payload.ver ?? 1) !== (row.session_version ?? 1)) {
      return null;
    }
    // Track 3.6 / F-03: Reject password-only cookies after MFA enrollment OR after ADMIN grace expires.
    const mfaEnabled = Boolean(row.mfa_enabled);
    if (mfaEnabled && payload.mfa !== true) {
      return null;
    }
    if (
      !mfaEnabled &&
      isMfaRequiredRole(row.role) &&
      computeAdminMfaGraceStatus({
        role: row.role,
        mfaEnabled: false,
        mfaGraceStartedAt: row.mfa_grace_started_at ?? null,
      }).overdue
    ) {
      return null;
    }
    return {
      id: row.user_id,
      name: row.name,
      email: row.email,
      role: row.role,
      active: row.active,
      doctorId: row.role === "DOCTOR" ? row.doctor_id : null,
      organizationId: row.organization_id,
      facilityId: row.facility_id,
      departmentId: row.department_id,
    };
  }

  // Mock-only fallback for offline Vitest unit suites lacking $queryRaw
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
      ...(includeDoctorProfile
        ? {
            doctorProfiles: {
              where: { facilityId: payload.facId },
              select: { id: true },
              take: 1,
            },
          }
        : {}),
    },
  });

  if (!user || !user.active || user.role !== payload.role) {
    return null;
  }

  const dbSessionVer = user.sessionVersion ?? 1;
  if ((payload.ver ?? 1) !== dbSessionVer) {
    return null;
  }

  const profiles =
    includeDoctorProfile && "doctorProfiles" in user
      ? ((user as { doctorProfiles?: Array<{ id: string }> }).doctorProfiles ?? [])
      : [];

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    doctorId: profiles[0]?.id ?? null,
    organizationId: payload.orgId,
    facilityId: payload.facId,
    departmentId: null,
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

export interface UserFacilityOption {
  organizationId: string;
  organizationName: string;
  facilityId: string;
  facilityCode: string;
  facilityName: string;
  timezone: string;
  role: UserRole;
  departmentId: string | null;
  doctorId: string | null;
}

interface UserFacilityRow {
  organization_id: string;
  organization_name: string;
  facility_id: string;
  facility_code: string;
  facility_name: string;
  timezone: string;
  role: UserRole;
  department_id: string | null;
  doctor_id: string | null;
}

export async function listUserFacilities(userId: string): Promise<UserFacilityOption[]> {
  if (typeof (prisma as unknown as { $queryRaw?: unknown }).$queryRaw !== "function") {
    return [];
  }
  const rows =
    typeof (prisma as unknown as { $transaction?: unknown }).$transaction === "function"
      ? await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
          return tx.$queryRaw<UserFacilityRow[]>`
            SELECT
              organization_id, organization_name, facility_id, facility_code,
              facility_name, timezone, role, department_id, doctor_id
            FROM public.list_user_facilities(${userId})
          `;
        })
      : await prisma.$queryRaw<UserFacilityRow[]>`
          SELECT
            organization_id, organization_name, facility_id, facility_code,
            facility_name, timezone, role, department_id, doctor_id
          FROM public.list_user_facilities(${userId})
        `;
  return rows.map((r) => ({
    organizationId: r.organization_id,
    organizationName: r.organization_name,
    facilityId: r.facility_id,
    facilityCode: r.facility_code,
    facilityName: r.facility_name,
    timezone: r.timezone,
    role: r.role,
    departmentId: r.department_id,
    doctorId: r.doctor_id,
  }));
}

export async function requirePermission(
  permission: Permission
): Promise<AuthenticatedUser> {
  const user = await requireAuth();
  return assertPermission(user, permission);
}
