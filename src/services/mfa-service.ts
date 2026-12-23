import { randomUUID } from "node:crypto";
import type { UserRole } from "@/generated/prisma/client";
import { prisma, withTenantTransaction } from "@/lib/prisma";
import { verifyPassword } from "@/lib/password";
import { buildQrSvgPath } from "@/lib/qr-svg";
import { assertClientIpForRateLimit } from "@/lib/rate-limit";
import {
  buildOtpauthUri,
  computeAdminMfaGraceStatus,
  decryptTotpSecret,
  encryptTotpSecret,
  generateMfaChallengeToken,
  generateRecoveryCodes,
  generateTotpSecret,
  hashMfaChallengeToken,
  hashRecoveryCode,
  verifyTotpCode,
} from "@/lib/totp";
import { conflict, forbidden, tooManyRequests, unauthorized } from "@/lib/errors";
import type { AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";

export const MFA_CHALLENGE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export interface UserMfaStatus {
  mfaEnabled: boolean;
  enrolledAt: string | null;
  unusedRecoveryCount: number;
  mfaGraceStartedAt: string | null;
  requiredForAdmin: boolean;
  graceExpiresAt: string | null;
  overdue: boolean;
}

interface MfaStatusRow {
  mfa_enabled: boolean;
  enrolled_at: Date | null;
  unused_recovery_count: number;
  mfa_grace_started_at: Date | null;
}

export async function getUserMfaStatus(
  userId: string,
  role: UserRole
): Promise<UserMfaStatus> {
  if (typeof (prisma as unknown as { $queryRaw?: unknown }).$queryRaw !== "function") {
    return {
      mfaEnabled: false,
      enrolledAt: null,
      unusedRecoveryCount: 0,
      mfaGraceStartedAt: null,
      requiredForAdmin: false,
      graceExpiresAt: null,
      overdue: false,
    };
  }
  const rows = await prisma.$queryRaw<MfaStatusRow[]>`
    SELECT mfa_enabled, enrolled_at, unused_recovery_count, mfa_grace_started_at
    FROM public.get_user_mfa_status(${userId})
  `;
  const row = rows[0];
  const mfaEnabled = Boolean(row?.mfa_enabled);
  const mfaGraceStartedAt = row?.mfa_grace_started_at ?? null;
  const grace = computeAdminMfaGraceStatus({
    role,
    mfaEnabled,
    mfaGraceStartedAt,
  });
  return {
    mfaEnabled,
    enrolledAt: row?.enrolled_at ? row.enrolled_at.toISOString() : null,
    unusedRecoveryCount: Number(row?.unused_recovery_count ?? 0),
    mfaGraceStartedAt: mfaGraceStartedAt ? mfaGraceStartedAt.toISOString() : null,
    requiredForAdmin: grace.required,
    graceExpiresAt: grace.graceExpiresAt ? grace.graceExpiresAt.toISOString() : null,
    overdue: grace.overdue,
  };
}

export async function createMfaChallengeForLogin(params: {
  userId: string;
  organizationId: string;
  facilityId: string;
  role: UserRole;
  purpose: "LOGIN_MFA" | "ENROLL_REQUIRED";
}): Promise<{ challengeToken: string; expiresAt: string; purpose: "LOGIN_MFA" | "ENROLL_REQUIRED" }> {
  const { rawToken, tokenHash } = generateMfaChallengeToken();
  const expiresAt = new Date(Date.now() + MFA_CHALLENGE_TTL_MS);
  const challengeId = `mfac_${randomUUID().replace(/-/g, "").slice(0, 24)}`;

  await prisma.$executeRaw`
    SELECT public.create_mfa_challenge(
      ${challengeId},
      ${params.userId},
      ${params.organizationId},
      ${params.facilityId},
      ${params.role}::"UserRole",
      ${tokenHash},
      ${params.purpose},
      ${expiresAt}::timestamp
    )
  `;

  return {
    challengeToken: rawToken,
    expiresAt: expiresAt.toISOString(),
    purpose: params.purpose,
  };
}

interface EnrollmentRow {
  factor_id: string;
  user_email: string;
}

interface EnrollChallengeOwnerRow {
  challenge_id: string;
  user_id: string;
  organization_id: string;
  facility_id: string;
  role: UserRole;
}

async function resolveEnrollChallengeContext(challengeToken: string): Promise<EnrollChallengeOwnerRow> {
  // Challenge-based enrollment reads strictly via ENROLL_REQUIRED challenge hash in RPCs.
  // First extract owner via a lightweight helper read? Avoid adding extra RPC: pass dummy lookup?
  // Wait: callers pass `challengeToken` to begin/verify endpoints — read owner safely from MfaChallenge!
  const tokenHash = hashMfaChallengeToken(challengeToken);
  const rows = await prisma.$queryRaw<EnrollChallengeOwnerRow[]>`
    SELECT challenge_id, user_id, organization_id, facility_id, role
    FROM public.read_enroll_mfa_challenge(${tokenHash})
  `;
  const row = rows[0];
  if (!row) {
    throw unauthorized("MFA enrollment challenge is invalid or expired");
  }
  return row;
}

export async function beginMfaEnrollment(params: {
  actor: AuthenticatedUser | null;
  challengeToken?: string;
  clientIp?: string;
}): Promise<{
  factorId: string;
  secret: string;
  otpauthUri: string;
  qr: { viewBoxSize: number; path: string };
}> {
  let targetUserId: string;
  let challengeHash: string | null = null;
  let orgId: string | null = null;
  let facId: string | null = null;

  if (params.actor) {
    targetUserId = params.actor.id;
    orgId = params.actor.organizationId ?? null;
    facId = params.actor.facilityId ?? null;
  } else if (params.challengeToken) {
    if (params.clientIp !== undefined) {
      assertClientIpForRateLimit(params.clientIp);
    }
    const chal = await resolveEnrollChallengeContext(params.challengeToken);
    targetUserId = chal.user_id;
    orgId = chal.organization_id;
    facId = chal.facility_id;
    challengeHash = hashMfaChallengeToken(params.challengeToken);
  } else {
    throw unauthorized("Authentication or enrollment challenge required");
  }

  const secret = generateTotpSecret();
  const encrypted = encryptTotpSecret(secret);
  const factorId = `mfaf_${randomUUID().replace(/-/g, "").slice(0, 24)}`;

  try {
    const rows =
      params.actor && orgId && facId
        ? await withTenantTransaction(
            { organizationId: orgId, facilityId: facId, userId: targetUserId },
            (tx) =>
              tx.$queryRaw<EnrollmentRow[]>`
                SELECT factor_id, user_email
                FROM public.begin_mfa_enrollment(
                  ${factorId},
                  ${targetUserId},
                  ${encrypted.ciphertext},
                  ${encrypted.keyVersion},
                  ${null}
                )
              `
          )
        : await prisma.$queryRaw<EnrollmentRow[]>`
            SELECT factor_id, user_email
            FROM public.begin_mfa_enrollment(
              ${factorId},
              ${targetUserId},
              ${encrypted.ciphertext},
              ${encrypted.keyVersion},
              ${challengeHash}
            )
          `;

    const row = rows[0];
    if (!row) {
      throw unauthorized("Unable to begin MFA enrollment");
    }
    const otpauthUri = buildOtpauthUri({
      issuer: "HIMSS",
      label: row.user_email,
      secret,
    });
    const qr = buildQrSvgPath(otpauthUri, 2);
    return { factorId: row.factor_id, secret, otpauthUri, qr };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("MFA_ALREADY_ENABLED")) {
      throw conflict("MFA is already enabled on this account. Disable it first to re-enroll.", "MFA_ALREADY_ENABLED");
    }
    throw err;
  }
}

interface PendingSecretRow {
  factor_id: string;
  encrypted_secret: string;
  key_version: number;
  challenge_id: string | null;
}

interface ActivatedRow {
  organization_id: string | null;
  facility_id: string | null;
  role: UserRole;
  user_name: string;
  user_email: string;
  session_version: number;
}

interface FailureRow {
  attempts: number;
  max_attempts: number;
  exhausted: boolean;
}

export async function confirmMfaEnrollment(params: {
  actor: AuthenticatedUser | null;
  challengeToken?: string;
  code: string;
  clientIp: string;
}): Promise<{
  recoveryCodes: string[];
  sessionUser: {
    id: string;
    name: string;
    email: string;
    role: UserRole;
    organizationId: string;
    facilityId: string;
    sessionVersion: number;
  } | null;
}> {
  let targetUserId: string;
  let challengeHash: string | null = null;
  let orgId: string | null = null;
  let facId: string | null = null;

  if (params.actor) {
    targetUserId = params.actor.id;
    orgId = params.actor.organizationId ?? null;
    facId = params.actor.facilityId ?? null;
  } else if (params.challengeToken) {
    assertClientIpForRateLimit(params.clientIp);
    const chal = await resolveEnrollChallengeContext(params.challengeToken);
    targetUserId = chal.user_id;
    orgId = chal.organization_id;
    facId = chal.facility_id;
    challengeHash = hashMfaChallengeToken(params.challengeToken);
  } else {
    throw unauthorized("Authentication or enrollment challenge required");
  }

  const pendingRows =
    params.actor && orgId && facId
      ? await withTenantTransaction(
          { organizationId: orgId, facilityId: facId, userId: targetUserId },
          (tx) =>
            tx.$queryRaw<PendingSecretRow[]>`
              SELECT factor_id, encrypted_secret, key_version, challenge_id
              FROM public.get_pending_mfa_secret(${targetUserId}, ${null})
            `
        )
      : await prisma.$queryRaw<PendingSecretRow[]>`
          SELECT factor_id, encrypted_secret, key_version, challenge_id
          FROM public.get_pending_mfa_secret(${targetUserId}, ${challengeHash})
        `;

  const pending = pendingRows[0];
  if (!pending) {
    throw conflict("No pending MFA enrollment found. Start enrollment again.", "MFA_ENROLLMENT_NOT_STARTED");
  }

  const secret = decryptTotpSecret(pending.encrypted_secret);
  const check = verifyTotpCode(secret, params.code);
  if (!check.valid) {
    if (pending.challenge_id && challengeHash) {
      const [fail] = await prisma.$queryRaw<FailureRow[]>`
        SELECT attempts, max_attempts, exhausted
        FROM public.record_mfa_challenge_failure(${challengeHash})
      `;
      if (fail?.exhausted) {
        throw tooManyRequests("Too many invalid MFA verification codes. Please sign in again.", 60);
      }
    }
    throw unauthorized("Invalid 6-digit authenticator code");
  }

  const recoveryCodes = generateRecoveryCodes(10);
  const recoveryIds = recoveryCodes.map(() => `mfarc_${randomUUID().replace(/-/g, "").slice(0, 24)}`);
  const recoveryHashes = recoveryCodes.map((c) => hashRecoveryCode(c));

  const activatedRows =
    params.actor && orgId && facId
      ? await withTenantTransaction(
          { organizationId: orgId, facilityId: facId, userId: targetUserId },
          (tx) =>
            tx.$queryRaw<ActivatedRow[]>`
              SELECT organization_id, facility_id, role, user_name, user_email, session_version
              FROM public.activate_mfa_enrollment(
                ${targetUserId},
                ${pending.factor_id},
                ${check.matchedStep}::bigint,
                ${recoveryIds}::text[],
                ${recoveryHashes}::text[],
                ${null}
              )
            `
        )
      : await prisma.$queryRaw<ActivatedRow[]>`
          SELECT organization_id, facility_id, role, user_name, user_email, session_version
          FROM public.activate_mfa_enrollment(
            ${targetUserId},
            ${pending.factor_id},
            ${check.matchedStep}::bigint,
            ${recoveryIds}::text[],
            ${recoveryHashes}::text[],
            ${challengeHash}
          )
        `;

  const act = activatedRows[0];
  const resolvedOrg = act?.organization_id ?? orgId;
  const resolvedFac = act?.facility_id ?? facId;
  if (resolvedOrg && resolvedFac) {
    await withTenantTransaction(
      { organizationId: resolvedOrg, facilityId: resolvedFac, userId: targetUserId },
      async (tx) => {
        await tx.auditLog.create({
          data: {
            organizationId: resolvedOrg,
            facilityId: resolvedFac,
            actorUserId: targetUserId,
            action: "MFA_ENROLLED",
            entityType: "User",
            entityId: targetUserId,
            details: {
              recoveryCodesIssued: recoveryCodes.length,
              viaMandatoryChallenge: Boolean(challengeHash),
              ip: params.clientIp,
            },
          },
        });
      }
    );
  }

  return {
    recoveryCodes,
    sessionUser:
      challengeHash && act && resolvedOrg && resolvedFac
        ? {
            id: targetUserId,
            name: act.user_name,
            email: act.user_email,
            role: act.role,
            organizationId: resolvedOrg,
            facilityId: resolvedFac,
            sessionVersion: act.session_version,
          }
        : null,
  };
}

interface ChallengeMaterialRow {
  challenge_id: string;
  user_id: string;
  organization_id: string;
  facility_id: string;
  role: UserRole;
  purpose: string;
  attempts: number;
  max_attempts: number;
  factor_id: string;
  encrypted_secret: string;
  key_version: number;
  last_used_step: bigint | null;
  user_name: string;
  user_email: string;
  user_active: boolean;
  session_version: number;
}

interface CompletedChallengeRow {
  user_id: string;
  organization_id: string;
  facility_id: string;
  role: UserRole;
  user_name: string;
  user_email: string;
  session_version: number;
}

export async function verifyMfaLoginChallenge(params: {
  challengeToken: string;
  code?: string;
  recoveryCode?: string;
  clientIp: string;
}): Promise<{
  id: string;
  name: string;
  email: string;
  role: UserRole;
  organizationId: string;
  facilityId: string;
  sessionVersion: number;
  usedRecoveryCode: boolean;
}> {
  assertClientIpForRateLimit(params.clientIp);
  const tokenHash = hashMfaChallengeToken(params.challengeToken);

  const rows = await prisma.$queryRaw<ChallengeMaterialRow[]>`
    SELECT
      challenge_id, user_id, organization_id, facility_id, role, purpose,
      attempts, max_attempts, factor_id, encrypted_secret, key_version,
      last_used_step, user_name, user_email, user_active, session_version
    FROM public.read_mfa_challenge_material(${tokenHash})
  `;
  const mat = rows[0];
  if (!mat || !mat.user_active) {
    throw unauthorized("MFA challenge is invalid, expired, or already used");
  }

  let completed: CompletedChallengeRow | undefined;
  let usedRecoveryCode = false;

  if (params.code) {
    const secret = decryptTotpSecret(mat.encrypted_secret);
    const check = verifyTotpCode(secret, params.code, {
      lastUsedStep: mat.last_used_step !== null ? BigInt(mat.last_used_step) : null,
    });
    if (!check.valid) {
      const [fail] = await prisma.$queryRaw<FailureRow[]>`
        SELECT attempts, max_attempts, exhausted
        FROM public.record_mfa_challenge_failure(${tokenHash})
      `;
      if (fail?.exhausted) {
        throw tooManyRequests("Too many failed MFA attempts. Please sign in again.", 60);
      }
      throw unauthorized(
        check.replayed
          ? "This authenticator code was already used. Wait for the next 30-second code."
          : "Invalid 6-digit authenticator code"
      );
    }

    try {
      const done = await prisma.$queryRaw<CompletedChallengeRow[]>`
        SELECT user_id, organization_id, facility_id, role, user_name, user_email, session_version
        FROM public.complete_mfa_challenge_totp(${tokenHash}, ${check.matchedStep}::bigint)
      `;
      completed = done[0];
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("MFA_CODE_REPLAYED")) {
        throw conflict("This authenticator code was already used. Wait for the next 30-second code.", "MFA_CODE_REPLAYED");
      }
      if (msg.includes("MFA_CHALLENGE_INVALID")) {
        throw unauthorized("MFA challenge is invalid, expired, or already used");
      }
      if (msg.includes("MEMBERSHIP_REVOKED") || msg.includes("ACCOUNT_DISABLED")) {
        throw forbidden("Account or facility membership is no longer active");
      }
      throw err;
    }
  } else if (params.recoveryCode) {
    usedRecoveryCode = true;
    const codeHash = hashRecoveryCode(params.recoveryCode);
    try {
      const done = await prisma.$queryRaw<CompletedChallengeRow[]>`
        SELECT user_id, organization_id, facility_id, role, user_name, user_email, session_version
        FROM public.complete_mfa_challenge_recovery(${tokenHash}, ${codeHash})
      `;
      completed = done[0];
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("MFA_RECOVERY_INVALID")) {
        const [fail] = await prisma.$queryRaw<FailureRow[]>`
          SELECT attempts, max_attempts, exhausted
          FROM public.record_mfa_challenge_failure(${tokenHash})
        `;
        if (fail?.exhausted) {
          throw tooManyRequests("Too many failed MFA attempts. Please sign in again.", 60);
        }
        throw unauthorized("Invalid or already-used recovery code");
      }
      if (msg.includes("MFA_CHALLENGE_INVALID")) {
        throw unauthorized("MFA challenge is invalid, expired, or already used");
      }
      if (msg.includes("MEMBERSHIP_REVOKED") || msg.includes("ACCOUNT_DISABLED")) {
        throw forbidden("Account or facility membership is no longer active");
      }
      throw err;
    }
  } else {
    throw unauthorized("Provide either a 6-digit authenticator code or a recovery code");
  }

  if (!completed) {
    throw unauthorized("MFA challenge verification failed");
  }

  await withTenantTransaction(
    {
      organizationId: completed.organization_id,
      facilityId: completed.facility_id,
      userId: completed.user_id,
    },
    async (tx) => {
      await tx.auditLog.create({
        data: {
          organizationId: completed.organization_id,
          facilityId: completed.facility_id,
          actorUserId: completed.user_id,
          action: usedRecoveryCode ? "LOGIN_MFA_RECOVERY_USED" : "LOGIN_MFA_SUCCEEDED",
          entityType: "User",
          entityId: completed.user_id,
          details: {
            email: completed.user_email,
            role: completed.role,
            ip: params.clientIp,
          },
        },
      });
    }
  );

  return {
    id: completed.user_id,
    name: completed.user_name,
    email: completed.user_email,
    role: completed.role,
    organizationId: completed.organization_id,
    facilityId: completed.facility_id,
    sessionVersion: completed.session_version,
    usedRecoveryCode,
  };
}

interface DisableReadRow {
  factor_id: string;
  encrypted_secret: string;
  key_version: number;
  last_used_step: bigint | null;
  password_hash: string;
  enabled: boolean;
}

export async function disableMfaForUser(
  actor: AuthenticatedUser,
  params: { password: string; code?: string; recoveryCode?: string; clientIp: string }
): Promise<void> {
  const tenant = requireTenantContext(actor);

  const rows = await withTenantTransaction(tenant, (tx) =>
    tx.$queryRaw<DisableReadRow[]>`
      SELECT factor_id, encrypted_secret, key_version, last_used_step, password_hash, enabled
      FROM public.get_user_mfa_secret_for_disable(${actor.id})
    `
  );
  const row = rows[0];
  if (!row || !row.enabled) {
    throw conflict("MFA is not currently enabled on this account", "MFA_NOT_ENABLED");
  }

  const passwordOk = await verifyPassword(params.password, row.password_hash);
  if (!passwordOk) {
    throw unauthorized("Current password is incorrect");
  }

  let usedStep: bigint | null = null;
  let recoveryHash: string | null = null;

  if (params.code) {
    const secret = decryptTotpSecret(row.encrypted_secret);
    const check = verifyTotpCode(secret, params.code, {
      lastUsedStep: row.last_used_step !== null ? BigInt(row.last_used_step) : null,
    });
    if (!check.valid) {
      throw unauthorized(
        check.replayed
          ? "This authenticator code was already used. Wait for the next 30-second code."
          : "Invalid 6-digit authenticator code"
      );
    }
    usedStep = check.matchedStep;
  } else if (params.recoveryCode) {
    recoveryHash = hashRecoveryCode(params.recoveryCode);
  } else {
    throw unauthorized("Provide either a 6-digit authenticator code or a recovery code");
  }

  try {
    await withTenantTransaction(tenant, async (tx) => {
      await tx.$executeRaw`
        SELECT public.disable_user_mfa(
          ${actor.id},
          ${row.factor_id},
          ${usedStep}::bigint,
          ${recoveryHash}
        )
      `;
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: actor.id,
          action: "MFA_DISABLED",
          entityType: "User",
          entityId: actor.id,
          details: {
            method: usedStep !== null ? "TOTP" : "RECOVERY_CODE",
            ip: params.clientIp,
          },
        },
      });
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("MFA_CODE_REPLAYED")) {
      throw conflict("This authenticator code was already used. Wait for the next 30-second code.", "MFA_CODE_REPLAYED");
    }
    if (msg.includes("MFA_RECOVERY_INVALID")) {
      throw unauthorized("Invalid or already-used recovery code");
    }
    throw err;
  }
}
