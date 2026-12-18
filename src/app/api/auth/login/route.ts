import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { DUMMY_PASSWORD_HASH, verifyPassword } from "@/lib/password";
import { setSessionCookie, signSessionToken } from "@/lib/auth";
import {
  clearLoginFailures,
  extractClientIp,
  reserveLoginAttempt,
} from "@/lib/rate-limit";
import { AUTH_MAX_JSON_BYTES, handleApiError, ok, readJsonBody } from "@/lib/api-response";
import { unauthorized } from "@/lib/errors";
import { loginSchema } from "@/validators/auth";

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request, AUTH_MAX_JSON_BYTES);
    const { email, password } = loginSchema.parse(body);
    const clientIp = extractClientIp(request);

    await reserveLoginAttempt(clientIp, email);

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
        doctorProfile: {
          select: { id: true },
        },
      },
    });

    if (!user || !user.active) {
      await verifyPassword(password, DUMMY_PASSWORD_HASH);
      await prisma.auditLog.create({
        data: {
          actorUserId: null,
          action: user ? "LOGIN_FAILED_DISABLED" : "LOGIN_FAILED",
          entityType: "User",
          entityId: user?.id ?? "unknown",
          details: {
            attemptedEmail: email,
            targetUserId: user?.id ?? null,
            ip: clientIp,
            actorType: "ANONYMOUS",
            reason: user ? "ACCOUNT_DISABLED" : "UNKNOWN_EMAIL",
          },
        },
      });
      throw unauthorized("Invalid email or password");
    }

    const passwordMatches = await verifyPassword(password, user.passwordHash);
    if (!passwordMatches) {
      await prisma.auditLog.create({
        data: {
          actorUserId: null,
          action: "LOGIN_FAILED",
          entityType: "User",
          entityId: user.id,
          details: {
            attemptedEmail: email,
            targetUserId: user.id,
            ip: clientIp,
            actorType: "ANONYMOUS",
            reason: "INVALID_PASSWORD",
          },
        },
      });
      throw unauthorized("Invalid email or password");
    }

    await clearLoginFailures(clientIp, email);
    await prisma.auditLog.create({
      data: {
        actorUserId: user.id,
        action: "LOGIN_SUCCEEDED",
        entityType: "User",
        entityId: user.id,
        details: { email, role: user.role, ip: clientIp },
      },
    });

    const token = await signSessionToken({
      sub: user.id,
      role: user.role,
      name: user.name,
      ver: user.sessionVersion ?? 1,
    });

    await setSessionCookie(token, request);

    return ok({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        active: user.active,
        doctorId: user.doctorProfile?.id ?? null,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
