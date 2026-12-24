import { randomUUID } from "node:crypto";
import { prisma, withTenantTransaction, withTransaction } from "@/lib/prisma";
import { applyTenantContextInTx, assertValidTenantContext } from "@/lib/tenant";
import { isDemoLoginBlockedInProd } from "@/lib/demo-policy";
import { hashPassword } from "@/lib/password";
import { assertClientIpForRateLimit, enforceRateLimitBuckets } from "@/lib/rate-limit";
import {
  assertPasswordResetDeliveryReady,
  buildPasswordResetUrl,
  generatePasswordResetToken,
  hashPasswordResetToken,
  type PasswordResetDeliveryProvider,
} from "@/lib/password-reset-delivery";
import { unauthorized } from "@/lib/errors";

export const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const PASSWORD_RESET_MAX_PER_IP = 10;
export const PASSWORD_RESET_MAX_CONFIRM_PER_IP = 20;
// F-10.6: Separate per-(ip, email) cap from global per-email cap so one IP cannot silently exhaust
// a legitimate user's entire reset quota while still capping mailbox bombing across IPs.
export const PASSWORD_RESET_MAX_PER_IP_EMAIL = 3;
export const PASSWORD_RESET_MAX_PER_EMAIL = 6;
export const PASSWORD_RESET_WINDOW_MS = 15 * 60 * 1000;

export const ENUMERATION_FREE_RESET_MESSAGE =
  "If an active account matches that email, a password reset link has been sent.";

async function reservePasswordResetRateLimit(ip: string, email: string): Promise<void> {
  assertClientIpForRateLimit(ip);
  const cleanEmail = email.trim().toLowerCase();
  await enforceRateLimitBuckets(
    [
      { key: `pwreset:ip:${ip}`, limit: PASSWORD_RESET_MAX_PER_IP },
      { key: `pwreset:ip_email:${ip}:${cleanEmail}`, limit: PASSWORD_RESET_MAX_PER_IP_EMAIL },
      { key: `pwreset:email:${cleanEmail}`, limit: PASSWORD_RESET_MAX_PER_EMAIL },
    ],
    PASSWORD_RESET_WINDOW_MS,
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
  scheduleDelivery?: (task: () => Promise<void>) => void;
}): Promise<{ accepted: true; message: string }> {
  // F-02: Fail closed BEFORE rate-limit/DB mutations when provider, APP_ORIGIN, or signing key is broken.
  const provider = params.providerOverride ?? assertPasswordResetDeliveryReady();
  const { rawToken, tokenHash } = generatePasswordResetToken();
  const resetUrl = buildPasswordResetUrl(rawToken, params.requestOrigin);
  await reservePasswordResetRateLimit(params.clientIp, params.email);

  // F-10.5: Block synthetic @hims.demo password-reset tokens/emails in production unless opted in,
  // returning the exact same enumeration-resistant 200 payload after rate limiting.
  if (isDemoLoginBlockedInProd(params.email)) {
    return {
      accepted: true,
      message: ENUMERATION_FREE_RESET_MESSAGE,
    };
  }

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
    const dispatchAndAudit = async () => {
      let delivered = false;
      try {
        const dispatch = await provider.sendResetLink({
          toEmail: target.user_email,
          recipientName: target.user_name,
          resetUrl,
          expiresAt,
        });
        delivered = Boolean(dispatch.delivered);
      } catch {
        // F-02: Never surface provider errors strictly for active accounts (prevents enumeration).
        console.error("[PASSWORD_RESET_DELIVERY_FAILED]", { provider: provider.name });
      }
      if (target.primary_org_id && target.primary_fac_id) {
        try {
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
                    delivered,
                    ip: params.clientIp,
                  },
                },
              });
            }
          );
        } catch {
          console.error("[PASSWORD_RESET_AUDIT_FAILED]", { provider: provider.name });
        }
      }
    };

    // F-02: Offload external HTTPS dispatch + audit via Next.js after() when running in a route
    // handler so response timing is uniform for existing, missing, and inactive emails.
    if (params.scheduleDelivery) {
      params.scheduleDelivery(dispatchAndAudit);
    } else {
      await dispatchAndAudit();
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
  await enforceRateLimitBuckets(
    [{ key: `pwreset_confirm:ip:${params.clientIp}`, limit: PASSWORD_RESET_MAX_CONFIRM_PER_IP }],
    PASSWORD_RESET_WINDOW_MS,
    "Too many password reset confirmation attempts. Please try again later."
  );
  const tokenHash = hashPasswordResetToken(params.token);
  const newPasswordHash = await hashPassword(params.newPassword);

  // Note on requestPasswordReset (F-09): email dispatch cannot sit inside a DB transaction;
  // confirmPasswordReset commits token consumption + PASSWORD_RESET_COMPLETED atomically below.
  let row: ConfirmResetRow | undefined;
  try {
    row = await withTransaction(async (tx) => {
      const rows = await tx.$queryRaw<ConfirmResetRow[]>`
        SELECT user_id, user_email, primary_org_id, primary_fac_id
        FROM public.confirm_password_reset_token(${tokenHash}, ${newPasswordHash})
      `;
      const confirmed = rows[0];
      if (!confirmed) return undefined;

      if (confirmed.primary_org_id && confirmed.primary_fac_id) {
        const tenant = assertValidTenantContext({
          organizationId: confirmed.primary_org_id,
          facilityId: confirmed.primary_fac_id,
          userId: confirmed.user_id,
        });
        await applyTenantContextInTx(tx, tenant);
        await tx.auditLog.create({
          data: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            actorUserId: confirmed.user_id,
            action: "PASSWORD_RESET_COMPLETED",
            entityType: "User",
            entityId: confirmed.user_id,
            details: {
              email: confirmed.user_email,
              mfaPreserved: true,
              allSessionsRevoked: true,
              ip: params.clientIp,
            },
          },
        });
      }
      return confirmed;
    });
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

  return { passwordReset: true, mfaPreserved: true };
}
