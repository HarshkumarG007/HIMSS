import { randomUUID } from "node:crypto";
import { prisma, withTenantTransaction } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";
import { assertClientIpForRateLimit } from "@/lib/rate-limit";
import {
  assertPasswordResetDeliveryReady,
  buildPasswordResetUrl,
  generatePasswordResetToken,
  hashPasswordResetToken,
  type PasswordResetDeliveryProvider,
} from "@/lib/password-reset-delivery";
import { tooManyRequests, unauthorized } from "@/lib/errors";

export const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const PASSWORD_RESET_MAX_PER_IP = 10;
export const PASSWORD_RESET_MAX_CONFIRM_PER_IP = 20;
export const PASSWORD_RESET_MAX_PER_EMAIL = 3;
export const PASSWORD_RESET_WINDOW_MS = 15 * 60 * 1000;

export const ENUMERATION_FREE_RESET_MESSAGE =
  "If an active account matches that email, a password reset link has been sent.";

async function reserveRateLimitBuckets(
  buckets: Array<{ key: string; limit: number }>,
  errorMessage: string
): Promise<void> {
  const loginAttempt = (
    prisma as unknown as {
      loginAttempt?: {
        upsert?: unknown;
      };
    }
  ).loginAttempt;
  if (!loginAttempt?.upsert || typeof prisma.$queryRaw !== "function") {
    return;
  }

  const now = new Date();
  const windowCutoff = new Date(now.getTime() - PASSWORD_RESET_WINDOW_MS);

  for (const bucket of buckets) {
    const rows = await prisma.$queryRaw<Array<{ failures: number }>>`
      INSERT INTO "LoginAttempt" ("key", "failures", "windowStart", "lockedUntil", "updatedAt")
      VALUES (${bucket.key}, 1, ${now}, NULL, ${now})
      ON CONFLICT ("key") DO UPDATE SET
        "failures" = CASE
          WHEN "LoginAttempt"."windowStart" < ${windowCutoff} THEN 1
          ELSE "LoginAttempt"."failures" + 1
        END,
        "windowStart" = CASE
          WHEN "LoginAttempt"."windowStart" < ${windowCutoff} THEN ${now}
          ELSE "LoginAttempt"."windowStart"
        END,
        "updatedAt" = ${now}
      RETURNING "failures"
    `;
    const attempts = Number(rows[0]?.failures ?? 0);
    if (attempts > bucket.limit) {
      throw tooManyRequests(errorMessage, Math.ceil(PASSWORD_RESET_WINDOW_MS / 1000));
    }
  }
}

async function reservePasswordResetRateLimit(ip: string, email: string): Promise<void> {
  assertClientIpForRateLimit(ip);
  const cleanEmail = email.trim().toLowerCase();
  await reserveRateLimitBuckets(
    [
      { key: `pwreset:ip:${ip}`, limit: PASSWORD_RESET_MAX_PER_IP },
      { key: `pwreset:email:${cleanEmail}`, limit: PASSWORD_RESET_MAX_PER_EMAIL },
    ],
    "Too many password reset requests. Please try again later."
  );
}

interface RequestResetRow {
  user_id: string;
  user_name: string;
  user_email: string;
  primary_org_id: string | null;
  primary_fac_id: string | null;
}

export async function requestPasswordReset(params: {
  email: string;
  clientIp: string;
  requestOrigin: string;
  providerOverride?: PasswordResetDeliveryProvider;
}): Promise<{ accepted: true; message: string }> {
  // Fail closed in production BEFORE rate-limit/DB work when no real delivery provider exists.
  const provider = params.providerOverride ?? assertPasswordResetDeliveryReady();
  await reservePasswordResetRateLimit(params.clientIp, params.email);

  const { rawToken, tokenHash } = generatePasswordResetToken();
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
  const resetId = `pwr_${randomUUID().replace(/-/g, "").slice(0, 24)}`;

  const rows = await prisma.$queryRaw<RequestResetRow[]>`
    SELECT user_id, user_name, user_email, primary_org_id, primary_fac_id
    FROM public.request_password_reset_token(
      ${resetId},
      ${params.email},
      ${tokenHash},
      ${params.clientIp},
      ${expiresAt}::timestamp
    )
  `;
  const target = rows[0];
  if (target) {
    const resetUrl = buildPasswordResetUrl(rawToken, params.requestOrigin);
    await provider.sendResetLink({
      toEmail: target.user_email,
      recipientName: target.user_name,
      resetUrl,
      expiresAt,
    });
    if (target.primary_org_id && target.primary_fac_id) {
      await withTenantTransaction(
        {
          organizationId: target.primary_org_id,
          facilityId: target.primary_fac_id,
          userId: target.user_id,
        },
        async (tx) => {
          await tx.auditLog.create({
            data: {
              organizationId: target.primary_org_id!,
              facilityId: target.primary_fac_id!,
              actorUserId: target.user_id,
              action: "PASSWORD_RESET_REQUESTED",
              entityType: "User",
              entityId: target.user_id,
              details: {
                provider: provider.name,
                ip: params.clientIp,
              },
            },
          });
        }
      );
    }
  }

  // Always return identical body for existing, missing, and inactive emails.
  return {
    accepted: true,
    message: ENUMERATION_FREE_RESET_MESSAGE,
  };
}

interface ConfirmResetRow {
  user_id: string;
  user_email: string;
  primary_org_id: string | null;
  primary_fac_id: string | null;
}

export async function confirmPasswordReset(params: {
  token: string;
  newPassword: string;
  clientIp: string;
}): Promise<{ passwordReset: true; mfaPreserved: true }> {
  assertClientIpForRateLimit(params.clientIp);
  await reserveRateLimitBuckets(
    [{ key: `pwreset_confirm:ip:${params.clientIp}`, limit: PASSWORD_RESET_MAX_CONFIRM_PER_IP }],
    "Too many password reset confirmation attempts. Please try again later."
  );
  const tokenHash = hashPasswordResetToken(params.token);
  const newPasswordHash = await hashPassword(params.newPassword);

  let row: ConfirmResetRow | undefined;
  try {
    const rows = await prisma.$queryRaw<ConfirmResetRow[]>`
      SELECT user_id, user_email, primary_org_id, primary_fac_id
      FROM public.confirm_password_reset_token(${tokenHash}, ${newPasswordHash})
    `;
    row = rows[0];
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (
      msg.includes("PASSWORD_RESET_TOKEN_INVALID") ||
      msg.includes("PASSWORD_RESET_ACCOUNT_DISABLED")
    ) {
      throw unauthorized("Password reset link is invalid, expired, or already used");
    }
    throw err;
  }

  if (!row) {
    throw unauthorized("Password reset link is invalid, expired, or already used");
  }

  if (row.primary_org_id && row.primary_fac_id) {
    await withTenantTransaction(
      {
        organizationId: row.primary_org_id,
        facilityId: row.primary_fac_id,
        userId: row.user_id,
      },
      async (tx) => {
        await tx.auditLog.create({
          data: {
            organizationId: row.primary_org_id!,
            facilityId: row.primary_fac_id!,
            actorUserId: row.user_id,
            action: "PASSWORD_RESET_COMPLETED",
            entityType: "User",
            entityId: row.user_id,
            details: {
              email: row.user_email,
              mfaPreserved: true,
              allSessionsRevoked: true,
              ip: params.clientIp,
            },
          },
        });
      }
    );
  }

  return { passwordReset: true, mfaPreserved: true };
}
