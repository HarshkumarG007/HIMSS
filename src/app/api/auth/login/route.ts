import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import type { UserRole } from "@/generated/prisma/client";
import { prisma, withTenantTransaction } from "@/lib/prisma";
import { DUMMY_PASSWORD_HASH, verifyPassword } from "@/lib/password";
import { setSessionCookie, signSessionToken } from "@/lib/auth";
import {
  clearLoginFailures,
  extractClientIp,
  reserveLoginAttempt,
} from "@/lib/rate-limit";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { forbidden, unauthorized } from "@/lib/errors";
import { createMfaChallengeForLogin, getUserMfaStatus } from "@/services/mfa-service";
import { loginSchema } from "@/validators/auth";

interface LoginMembership {
  organizationId: string;
  facilityId: string;
  departmentId: string | null;
  role: UserRole;
  doctorId: string | null;
}

interface LoginLookupRow {
  user_id: string;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  active: boolean;
  session_version: number;
  memberships: LoginMembership[];
}

async function recordAnonLoginFailure(
  attemptedEmail: string,
  ip: string,
  reason: string,
  action: "LOGIN_FAILED" | "LOGIN_FAILED_DISABLED",
  targetUserId: string | null
) {
  if (typeof (prisma as unknown as { $executeRaw?: unknown }).$executeRaw === "function") {
    await prisma.$executeRaw`
      SELECT public.record_anonymous_login_failure(
        ${`aud_${randomUUID()}`},
        ${attemptedEmail},
        ${ip},
        ${reason},
        ${action},
        ${targetUserId}
      )
    `;
    return;
  }
  await prisma.auditLog.create({
    data: {
      actorUserId: null,
      organizationId: null,
      facilityId: null,
      action,
      entityType: "User",
      entityId: targetUserId ?? "unknown",
      details: {
        attemptedEmail,
        targetUserId,
        ip,
        actorType: "ANONYMOUS",
        reason,
      },
    },
  });
}

async function lookupUserForLogin(email: string): Promise<LoginLookupRow | null> {
  if (typeof (prisma as unknown as { $queryRaw?: unknown }).$queryRaw === "function") {
    const rows = await prisma.$queryRaw<LoginLookupRow[]>`
      SELECT user_id, name, email, password_hash, role, active, session_version, memberships
      FROM public.lookup_user_for_login(${email})
    `;
    return rows[0] ?? null;
  }
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      email: true,
      passwordHash: true,
      role: true,
      active: true,
      sessionVersion: true,
      memberships: {
        where: { active: true },
        select: {
          organizationId: true,
          facilityId: true,
          departmentId: true,
          role: true,
        },
        orderBy: [{ createdAt: "asc" }],
      },
      doctorProfiles: {
        select: { id: true, facilityId: true },
      },
    },
  });
  if (!user) return null;
  const memberships: LoginMembership[] = (user.memberships ?? []).map((m) => ({
    organizationId: m.organizationId,
    facilityId: m.facilityId,
    departmentId: m.departmentId,
    role: m.role,
    doctorId:
      user.doctorProfiles?.find((d) => d.facilityId === m.facilityId)?.id ?? null,
  }));
  return {
    user_id: user.id,
    name: user.name,
    email: user.email,
    password_hash: user.passwordHash,
    role: user.role,
    active: user.active,
    session_version: user.sessionVersion ?? 1,
    memberships,
  };
}

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request, AUTH_MAX_JSON_BYTES);
    const { email, password, facilityId: requestedFacilityId } = loginSchema.parse(body);
    const clientIp = extractClientIp(request);

    await reserveLoginAttempt(clientIp, email);

    // E3-A.1 (#40): Block synthetic @hims.demo (and subdomain) authentication in production unless opted in.
    // Dynamic env key read prevents static compile-time replacement under Turbopack `next build`.
    const demoFlagKey = "NEXT_PUBLIC_ENABLE_DEMO_LOGIN";
    const normalizedEmail = email.toLowerCase();
    const isDemoEmail =
      normalizedEmail.endsWith("@hims.demo") || normalizedEmail.endsWith(".hims.demo");
    if (
      process.env.NODE_ENV === "production" &&
      process.env[demoFlagKey] !== "true" &&
      isDemoEmail
    ) {
      await verifyPassword(password, DUMMY_PASSWORD_HASH);
      await recordAnonLoginFailure(
        email,
        clientIp,
        "DEMO_LOGIN_DISABLED",
        "LOGIN_FAILED_DISABLED",
        null
      );
      throw unauthorized("Invalid email or password");
    }

    const user = await lookupUserForLogin(email);

    if (!user || !user.active) {
      await verifyPassword(password, DUMMY_PASSWORD_HASH);
      await recordAnonLoginFailure(
        email,
        clientIp,
        user ? "ACCOUNT_DISABLED" : "UNKNOWN_EMAIL",
        user ? "LOGIN_FAILED_DISABLED" : "LOGIN_FAILED",
        user?.user_id ?? null
      );
      throw unauthorized("Invalid email or password");
    }

    const passwordMatches = await verifyPassword(password, user.password_hash);
    if (!passwordMatches) {
      await recordAnonLoginFailure(
        email,
        clientIp,
        "INVALID_PASSWORD",
        "LOGIN_FAILED",
        user.user_id
      );
      throw unauthorized("Invalid email or password");
    }

    const memberships = Array.isArray(user.memberships) ? user.memberships : [];
    const selectedMembership = requestedFacilityId
      ? memberships.find((m) => m.facilityId === requestedFacilityId)
      : memberships[0];

    if (!selectedMembership) {
      await recordAnonLoginFailure(
        email,
        clientIp,
        requestedFacilityId ? "FACILITY_MEMBERSHIP_DENIED" : "NO_ACTIVE_FACILITY_MEMBERSHIP",
        "LOGIN_FAILED_DISABLED",
        user.user_id
      );
      throw forbidden("Account has no active membership for the requested facility");
    }

    // Track 3 / T3.1 + Track 3.6 / F-01: Enforce MFA before issuing any session cookie.
    // Do NOT clear login failure buckets before MFA completes — otherwise one IP holding a
    // compromised password could repeatedly mint fresh challenges.
    const mfaStatus = await getUserMfaStatus(user.user_id, selectedMembership.role);
    if (mfaStatus.mfaEnabled || mfaStatus.overdue) {
      const purpose = mfaStatus.mfaEnabled ? "LOGIN_MFA" : "ENROLL_REQUIRED";
      const challenge = await createMfaChallengeForLogin({
        userId: user.user_id,
        organizationId: selectedMembership.organizationId,
        facilityId: selectedMembership.facilityId,
        role: selectedMembership.role,
        purpose,
        clientIp,
      });
      return ok({
        mfaRequired: true,
        mfaEnrollmentRequired: purpose === "ENROLL_REQUIRED",
        purpose: challenge.purpose,
        challengeToken: challenge.challengeToken,
        expiresAt: challenge.expiresAt,
      });
    }

    await clearLoginFailures(clientIp, email);

    await withTenantTransaction(
      {
        organizationId: selectedMembership.organizationId,
        facilityId: selectedMembership.facilityId,
        userId: user.user_id,
      },
      async (tx) => {
        await tx.auditLog.create({
          data: {
            organizationId: selectedMembership.organizationId,
            facilityId: selectedMembership.facilityId,
            actorUserId: user.user_id,
            action: "LOGIN_SUCCEEDED",
            entityType: "User",
            entityId: user.user_id,
            details: {
              email,
              role: selectedMembership.role,
              facilityId: selectedMembership.facilityId,
              ip: clientIp,
            },
          },
        });
      }
    );

    const token = await signSessionToken({
      sub: user.user_id,
      role: selectedMembership.role,
      name: user.name,
      ver: user.session_version ?? 1,
      orgId: selectedMembership.organizationId,
      facId: selectedMembership.facilityId,
    });

    await setSessionCookie(token, request);

    return ok({
      mfaEnrollmentRecommended: mfaStatus.requiredForAdmin,
      mfaGraceExpiresAt: mfaStatus.graceExpiresAt,
      user: {
        id: user.user_id,
        name: user.name,
        email: user.email,
        role: selectedMembership.role,
        active: user.active,
        doctorId: selectedMembership.doctorId ?? null,
        organizationId: selectedMembership.organizationId,
        facilityId: selectedMembership.facilityId,
        departmentId: selectedMembership.departmentId ?? null,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
