import { randomUUID } from "node:crypto";
import type { UserRole } from "@/generated/prisma/client";
import { prisma, withTenantTransaction, withTransaction } from "@/lib/prisma";
import { verifyPassword } from "@/lib/password";
import { buildQrSvgPath } from "@/lib/qr-svg";
import {
  assertClientIpForRateLimit,
  clearLoginFailures,
  clearRateLimitBucket,
  enforceRateLimitBuckets,
  refundLoginEmailReservation,
} from "@/lib/rate-limit";
import {
  buildOtpauthUri,
  computeAdminMfaGraceStatus,
  decryptTotpSecret,
  encryptTotpSecret,
  generateMfaChallengeToken,
  generateRecoveryCodes,
  generateTotpSecret,
  hashMfaChallengeToken,
  hashMfaChallengeTokenCandidates,
  hashRecoveryCode,
  hashRecoveryCodeCandidates,
  verifyTotpCode,
} from "@/lib/totp";
import { conflict, forbidden, tooManyRequests, unauthorized } from "@/lib/errors";
import type { AuthenticatedUser } from "@/lib/rbac";
import { applyTenantContextInTx, assertValidTenantContext, requireTenantContext } from "@/lib/tenant";

export const MFA_CHALLENGE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MFA_RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const MFA_MAX_CHALLENGE_MINTS_PER_USER = 10;
export const MFA_MAX_CHALLENGE_VERIFY_PER_IP = 30;
export const MFA_MAX_CHALLENGE_VERIFY_PER_TOKEN = 10;
export const MFA_MAX_ENROLL_START_PER_IP = 20;
export const MFA_MAX_ENROLL_START_PER_USER = 10;
export const MFA_MAX_ENROLL_VERIFY_PER_IP = 30;
export const MFA_MAX_ENROLL_VERIFY_FAILS_PER_USER = 5;
export const MFA_MAX_DISABLE_PER_IP = 20;
export const MFA_MAX_DISABLE_FAILS_PER_USER = 5;
export const MFA_MAX_USER_VERIFY_FAILS = 10;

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

const SKIP_MFA_SQL_MAP = Symbol("skipMfaSqlMap");

async function writeAuditLogUnmapped(
  tx: Parameters<Parameters<typeof withTransaction>[0]>[0],
  data: Parameters<Parameters<Parameters<typeof withTransaction>[0]>[0]["auditLog"]["create"]>[0]["data"]
): Promise<void> {
  try {
    await tx.auditLog.create({ data });
  } catch (err) {
    if (err && typeof err === "object") {
      (err as Record<symbol, boolean>)[SKIP_MFA_SQL_MAP] = true;
    }
    throw err;
  }
}

function mapMfaSqlError(err: unknown): never {
  if (err && typeof err === "object" && SKIP_MFA_SQL_MAP in err) {
    throw err;
  }
  const msg = err instanceof Error ? err.message : "";
  if (msg.includes("MFA_ENROLLMENT_CONFLICT")) {
    throw conflict(
      "MFA enrollment was started concurrently. Please retry enabling your authenticator app.",
      "MFA_ENROLLMENT_CONFLICT"
    );
  }
  if (msg.includes("MFA_ALREADY_ENABLED_OR_MISSING")) {
    throw conflict(
      "MFA is already enabled or enrollment has not been started.",
      "MFA_ALREADY_ENABLED_OR_MISSING"
    );
  }
  if (msg.includes("MFA_ALREADY_ENABLED")) {
    throw conflict(
      "MFA is already enabled on this account. Disable it first to re-enroll.",
      "MFA_ALREADY_ENABLED"
    );
  }
  if (msg.includes("MFA_FACTOR_DISABLED")) {
    throw conflict("MFA is not currently enabled on this account.", "MFA_FACTOR_DISABLED");
  }
  if (msg.includes("MFA_CODE_REPLAYED")) {
    throw conflict(
      "This authenticator code was already used. Wait for the next 30-second code.",
      "MFA_CODE_REPLAYED"
    );
  }
  if (msg.includes("MFA_RECOVERY_INVALID")) {
    throw unauthorized("Invalid or already-used recovery code");
  }
  if (msg.includes("MFA_CHALLENGE_INVALID")) {
    throw unauthorized("MFA challenge is invalid, expired, or already used");
  }
  if (msg.includes("MEMBERSHIP_REVOKED") || msg.includes("ACCOUNT_DISABLED")) {
    throw forbidden("Account or facility membership is no longer active");
  }
  if (msg.includes("42501") || /unauthorized mfa/i.test(msg)) {
    throw unauthorized("MFA authorization failed or enrollment challenge expired");
  }
  throw err;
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
  clientIp?: string;
}): Promise<{ challengeToken: string; expiresAt: string; purpose: "LOGIN_MFA" | "ENROLL_REQUIRED" }> {
  // F-01: Cap fresh challenge minting per account so a single IP cannot reset the 5-attempt window rapidly.
  await enforceRateLimitBuckets(
    [{ key: `mfa_mint:user:${params.userId}`, limit: MFA_MAX_CHALLENGE_MINTS_PER_USER }],
    MFA_RATE_WINDOW_MS,
    "Too many MFA sign-in challenges requested. Please wait before trying again."
  );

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

async function resolveEnrollChallengeContext(
  challengeToken: string
): Promise<{ row: EnrollChallengeOwnerRow; tokenHash: string }> {
  const candidates = hashMfaChallengeTokenCandidates(challengeToken);
  for (const tokenHash of candidates) {
    const rows = await prisma.$queryRaw<EnrollChallengeOwnerRow[]>`
      SELECT challenge_id, user_id, organization_id, facility_id, role
      FROM public.read_enroll_mfa_challenge(${tokenHash})
    `;
    if (rows[0]) {
      return { row: rows[0], tokenHash };
    }
  }
  throw unauthorized("MFA enrollment challenge is invalid or expired");
}

interface PendingSecretRow {
  factor_id: string;
  encrypted_secret: string;
  key_version: number;
  challenge_id: string | null;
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
    if (params.clientIp !== undefined) {
      assertClientIpForRateLimit(params.clientIp);
      await enforceRateLimitBuckets(
        [
          { key: `mfa_enroll:ip:${params.clientIp}`, limit: MFA_MAX_ENROLL_START_PER_IP },
          { key: `mfa_enroll:user:${targetUserId}`, limit: MFA_MAX_ENROLL_START_PER_USER },
        ],
        MFA_RATE_WINDOW_MS,
        "Too many MFA enrollment attempts. Please wait before trying again."
      );
    }
  } else if (params.challengeToken) {
    if (params.clientIp !== undefined) {
      assertClientIpForRateLimit(params.clientIp);
      await enforceRateLimitBuckets(
        [{ key: `mfa_enroll:ip:${params.clientIp}`, limit: MFA_MAX_ENROLL_START_PER_IP }],
        MFA_RATE_WINDOW_MS,
        "Too many MFA enrollment attempts. Please wait before trying again."
      );
    }
    const resolved = await resolveEnrollChallengeContext(params.challengeToken);
    targetUserId = resolved.row.user_id;
    orgId = resolved.row.organization_id;
    facId = resolved.row.facility_id;
    challengeHash = resolved.tokenHash;
    await enforceRateLimitBuckets(
      [{ key: `mfa_enroll:user:${targetUserId}`, limit: MFA_MAX_ENROLL_START_PER_USER }],
      MFA_RATE_WINDOW_MS,
      "Too many MFA enrollment attempts. Please wait before trying again."
    );
  } else {
    throw unauthorized("Authentication or enrollment challenge required");
  }

  // F-05: Reuse existing disabled factorId (if re-enrolling after disable) so v2 AAD matches DB row id.
  let factorId = `mfaf_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  try {
    const existingRows =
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
    if (existingRows[0]?.factor_id) {
      factorId = existingRows[0].factor_id;
    }
  } catch (err) {
    mapMfaSqlError(err);
  }

  const secret = generateTotpSecret();
  const encrypted = encryptTotpSecret(secret, { userId: targetUserId, factorId });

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
    mapMfaSqlError(err);
  }
}

interface ActivatedRow {
  organization_id: string | null;
  facility_id: string | null;
  role: UserRole;
  user_name: string;
  user_email: string;
  session_version: number;
}

interface ReservedAttemptRow {
  reserved: boolean;
  exhausted: boolean;
  attempts: number;
  max_attempts: number;
  challenge_id: string | null;
  user_id: string | null;
  organization_id: string | null;
  facility_id: string | null;
  role: UserRole | null;
  factor_id: string | null;
  encrypted_secret: string | null;
  key_version: number | null;
  last_used_step: bigint | null;
  user_name: string | null;
  user_email: string | null;
  user_active: boolean | null;
  session_version: number | null;
}

interface FailureRow {
  attempts: number;
  max_attempts: number;
  exhausted: boolean;
}

async function reserveChallengeAttemptWithRotation(
  rawToken: string,
  expectedPurpose: "LOGIN_MFA" | "ENROLL_REQUIRED"
): Promise<{ row: ReservedAttemptRow; tokenHash: string } | null> {
  const candidates = hashMfaChallengeTokenCandidates(rawToken);
  for (const tokenHash of candidates) {
    const rows = await prisma.$queryRaw<ReservedAttemptRow[]>`
      SELECT
        reserved, exhausted, attempts, max_attempts, challenge_id, user_id,
        organization_id, facility_id, role, factor_id, encrypted_secret, key_version,
        last_used_step, user_name, user_email, user_active, session_version
      FROM public.reserve_mfa_challenge_attempt(${tokenHash}, ${expectedPurpose})
    `;
    const row = rows[0];
    if (row && (row.reserved || row.exhausted || row.challenge_id)) {
      return { row, tokenHash };
    }
  }
  return null;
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
  assertClientIpForRateLimit(params.clientIp);
  await enforceRateLimitBuckets(
    [{ key: `mfa_venroll:ip:${params.clientIp}`, limit: MFA_MAX_ENROLL_VERIFY_PER_IP }],
    MFA_RATE_WINDOW_MS,
    "Too many MFA verification attempts. Please wait before trying again."
  );

  let targetUserId: string;
  let challengeHash: string | null = null;
  let orgId: string | null = null;
  let facId: string | null = null;
  let factorId: string;
  let encryptedSecret: string;
  let keyVersion: number;
  let reservedAttempts = 0;
  let reservedMaxAttempts = 5;

  if (params.actor) {
    targetUserId = params.actor.id;
    orgId = params.actor.organizationId ?? null;
    facId = params.actor.facilityId ?? null;
    // F-01: Atomically pre-reserve verification attempt BEFORE decrypting/checking TOTP; cleared on success.
    await enforceRateLimitBuckets(
      [{ key: `mfa_venroll_fail:user:${targetUserId}`, limit: MFA_MAX_ENROLL_VERIFY_FAILS_PER_USER }],
      MFA_RATE_WINDOW_MS,
      "Too many invalid MFA verification codes. Please wait before trying again."
    );

    let pendingRows: PendingSecretRow[] = [];
    try {
      pendingRows =
        orgId && facId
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
              FROM public.get_pending_mfa_secret(${targetUserId}, ${null})
            `;
    } catch (err) {
      mapMfaSqlError(err);
    }

    const pending = pendingRows[0];
    if (!pending) {
      throw conflict("No pending MFA enrollment found. Start enrollment again.", "MFA_ENROLLMENT_NOT_STARTED");
    }
    factorId = pending.factor_id;
    encryptedSecret = pending.encrypted_secret;
    keyVersion = pending.key_version;
  } else if (params.challengeToken) {
    // F-01: Reserve attempt atomically BEFORE decrypting or evaluating the 6-digit TOTP code.
    const reserved = await reserveChallengeAttemptWithRotation(
      params.challengeToken,
      "ENROLL_REQUIRED"
    );
    if (!reserved) {
      throw unauthorized("MFA enrollment challenge is invalid or expired");
    }
    const { row, tokenHash } = reserved;
    if (row.exhausted) {
      throw tooManyRequests("Too many invalid MFA verification codes. Please sign in again.", 60);
    }
    if (!row.reserved || !row.factor_id || !row.encrypted_secret || !row.user_id) {
      throw conflict("No pending MFA enrollment found. Start enrollment again.", "MFA_ENROLLMENT_NOT_STARTED");
    }
    targetUserId = row.user_id;
    orgId = row.organization_id;
    facId = row.facility_id;
    challengeHash = tokenHash;
    factorId = row.factor_id;
    encryptedSecret = row.encrypted_secret;
    keyVersion = row.key_version ?? 1;
    reservedAttempts = row.attempts;
    reservedMaxAttempts = row.max_attempts;
  } else {
    throw unauthorized("Authentication or enrollment challenge required");
  }

  const secret = decryptTotpSecret(encryptedSecret, {
    userId: targetUserId,
    factorId,
    keyVersion,
  });
  const check = verifyTotpCode(secret, params.code);
  if (!check.valid) {
    if (challengeHash && reservedAttempts >= reservedMaxAttempts) {
      await prisma.$queryRaw<FailureRow[]>`
        SELECT attempts, max_attempts, exhausted
        FROM public.record_mfa_challenge_failure(${challengeHash})
      `;
      throw tooManyRequests("Too many invalid MFA verification codes. Please sign in again.", 60);
    }
    throw unauthorized("Invalid 6-digit authenticator code");
  }

  const recoveryCodes = generateRecoveryCodes(10);
  const recoveryIds = recoveryCodes.map(() => `mfarc_${randomUUID().replace(/-/g, "").slice(0, 24)}`);
  const recoveryHashes = recoveryCodes.map((c) => hashRecoveryCode(c));

  // F-09: Activate MFA factor + write MFA_ENROLLED audit atomically in one DB transaction.
  let act: ActivatedRow | undefined;
  try {
    act = await (params.actor && orgId && facId
      ? withTenantTransaction(
          { organizationId: orgId, facilityId: facId, userId: targetUserId },
          async (tx) => {
            const rows = await tx.$queryRaw<ActivatedRow[]>`
              SELECT organization_id, facility_id, role, user_name, user_email, session_version
              FROM public.activate_mfa_enrollment(
                ${targetUserId},
                ${factorId},
                ${check.matchedStep}::bigint,
                ${recoveryIds}::text[],
                ${recoveryHashes}::text[],
                ${null}
              )
            `;
            const activated = rows[0];
            const resOrg = activated?.organization_id ?? orgId;
            const resFac = activated?.facility_id ?? facId;
            if (activated && resOrg && resFac) {
              await writeAuditLogUnmapped(tx, {
                organizationId: resOrg,
                facilityId: resFac,
                actorUserId: targetUserId,
                action: "MFA_ENROLLED",
                entityType: "User",
                entityId: targetUserId,
                details: {
                  recoveryCodesIssued: recoveryCodes.length,
                  viaMandatoryChallenge: false,
                  ip: params.clientIp,
                },
              });
            }
            return activated;
          }
        )
      : withTransaction(async (tx) => {
          const rows = await tx.$queryRaw<ActivatedRow[]>`
            SELECT organization_id, facility_id, role, user_name, user_email, session_version
            FROM public.activate_mfa_enrollment(
              ${targetUserId},
              ${factorId},
              ${check.matchedStep}::bigint,
              ${recoveryIds}::text[],
              ${recoveryHashes}::text[],
              ${challengeHash}
            )
          `;
          const activated = rows[0];
          const resOrg = activated?.organization_id ?? orgId;
          const resFac = activated?.facility_id ?? facId;
          if (activated && resOrg && resFac) {
            const tenant = assertValidTenantContext({
              organizationId: resOrg,
              facilityId: resFac,
              userId: targetUserId,
            });
            await applyTenantContextInTx(tx, tenant);
            await writeAuditLogUnmapped(tx, {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              actorUserId: targetUserId,
              action: "MFA_ENROLLED",
              entityType: "User",
              entityId: targetUserId,
              details: {
                recoveryCodesIssued: recoveryCodes.length,
                viaMandatoryChallenge: Boolean(challengeHash),
                ip: params.clientIp,
              },
            });
          }
          return activated;
        }));
  } catch (err) {
    mapMfaSqlError(err);
  }

  const resolvedOrg = act?.organization_id ?? orgId;
  const resolvedFac = act?.facility_id ?? facId;

  if (params.actor) {
    await clearRateLimitBucket(`mfa_venroll_fail:user:${targetUserId}`);
  } else if (act?.user_email) {
    await Promise.all([
      clearLoginFailures(params.clientIp, act.user_email),
      refundLoginEmailReservation(act.user_email),
    ]);
  }

  // F-03: Return refreshed sessionUser on BOTH challenge and authenticated paths so the
  // enrolling tab receives a new JWT with `mfa: true` and the bumped sessionVersion while
  // every pre-MFA password-only cookie elsewhere is immediately invalidated.
  return {
    recoveryCodes,
    sessionUser:
      act && resolvedOrg && resolvedFac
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
  const tokenPrefix = hashMfaChallengeToken(params.challengeToken).slice(0, 24);
  await enforceRateLimitBuckets(
    [
      { key: `mfa_chal:ip:${params.clientIp}`, limit: MFA_MAX_CHALLENGE_VERIFY_PER_IP },
      { key: `mfa_chal:tok:${tokenPrefix}`, limit: MFA_MAX_CHALLENGE_VERIFY_PER_TOKEN },
    ],
    MFA_RATE_WINDOW_MS,
    "Too many MFA verification attempts. Please wait before trying again."
  );

  // F-01: Reserve attempt slot atomically inside PostgreSQL BEFORE evaluating TOTP or recovery codes.
  const reserved = await reserveChallengeAttemptWithRotation(params.challengeToken, "LOGIN_MFA");
  if (!reserved) {
    throw unauthorized("MFA challenge is invalid, expired, or already used");
  }
  const { row: mat, tokenHash } = reserved;
  if (mat.exhausted) {
    throw tooManyRequests("Too many failed MFA attempts. Please sign in again.", 60);
  }
  if (
    !mat.reserved ||
    !mat.user_active ||
    !mat.user_id ||
    !mat.factor_id ||
    !mat.encrypted_secret
  ) {
    throw unauthorized("MFA challenge is invalid, expired, or already used");
  }

  // F-01: Atomically pre-reserve account-level MFA verification attempt BEFORE decrypting/checking codes.
  await enforceRateLimitBuckets(
    [{ key: `mfa_fail:user:${mat.user_id}`, limit: MFA_MAX_USER_VERIFY_FAILS }],
    MFA_RATE_WINDOW_MS,
    "Too many failed MFA attempts for this account. Please wait before trying again."
  );

  let completed: CompletedChallengeRow | undefined;
  let usedRecoveryCode = false;

  if (params.code) {
    const secret = decryptTotpSecret(mat.encrypted_secret, {
      userId: mat.user_id,
      factorId: mat.factor_id,
      keyVersion: mat.key_version ?? 1,
    });
    const check = verifyTotpCode(secret, params.code, {
      lastUsedStep: mat.last_used_step !== null ? BigInt(mat.last_used_step) : null,
    });
    if (!check.valid) {
      if (mat.attempts >= mat.max_attempts) {
        await prisma.$queryRaw<FailureRow[]>`
          SELECT attempts, max_attempts, exhausted
          FROM public.record_mfa_challenge_failure(${tokenHash})
        `;
        throw tooManyRequests("Too many failed MFA attempts. Please sign in again.", 60);
      }
      throw unauthorized(
        check.replayed
          ? "This authenticator code was already used. Wait for the next 30-second code."
          : "Invalid 6-digit authenticator code"
      );
    }

    // F-09: Commit challenge consumption + LOGIN_MFA_SUCCEEDED audit atomically in one DB tx.
    try {
      completed = await withTransaction(async (tx) => {
        const done = await tx.$queryRaw<CompletedChallengeRow[]>`
          SELECT user_id, organization_id, facility_id, role, user_name, user_email, session_version
          FROM public.complete_mfa_challenge_totp(${tokenHash}, ${check.matchedStep}::bigint)
        `;
        const row = done[0];
        if (!row) return undefined;
        const tenant = assertValidTenantContext({
          organizationId: row.organization_id,
          facilityId: row.facility_id,
          userId: row.user_id,
        });
        await applyTenantContextInTx(tx, tenant);
        await writeAuditLogUnmapped(tx, {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: row.user_id,
          action: "LOGIN_MFA_SUCCEEDED",
          entityType: "User",
          entityId: row.user_id,
          details: {
            email: row.user_email,
            role: row.role,
            ip: params.clientIp,
          },
        });
        return row;
      });
    } catch (err) {
      mapMfaSqlError(err);
    }
  } else if (params.recoveryCode) {
    usedRecoveryCode = true;
    const codeHashes = hashRecoveryCodeCandidates(params.recoveryCode);
    let lastErr: unknown = null;
    for (const codeHash of codeHashes) {
      try {
        completed = await withTransaction(async (tx) => {
          const done = await tx.$queryRaw<CompletedChallengeRow[]>`
            SELECT user_id, organization_id, facility_id, role, user_name, user_email, session_version
            FROM public.complete_mfa_challenge_recovery(${tokenHash}, ${codeHash})
          `;
          const row = done[0];
          if (!row) return undefined;
          const tenant = assertValidTenantContext({
            organizationId: row.organization_id,
            facilityId: row.facility_id,
            userId: row.user_id,
          });
          await applyTenantContextInTx(tx, tenant);
          await writeAuditLogUnmapped(tx, {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            actorUserId: row.user_id,
            action: "LOGIN_MFA_RECOVERY_USED",
            entityType: "User",
            entityId: row.user_id,
            details: {
              email: row.user_email,
              role: row.role,
              ip: params.clientIp,
            },
          });
          return row;
        });
        if (completed) break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        if (msg.includes("MFA_RECOVERY_INVALID")) {
          lastErr = err;
          continue;
        }
        mapMfaSqlError(err);
      }
    }
    if (!completed && lastErr) {
      if (mat.attempts >= mat.max_attempts) {
        await prisma.$queryRaw<FailureRow[]>`
          SELECT attempts, max_attempts, exhausted
          FROM public.record_mfa_challenge_failure(${tokenHash})
        `;
        throw tooManyRequests("Too many failed MFA attempts. Please sign in again.", 60);
      }
      throw unauthorized("Invalid or already-used recovery code");
    }
  } else {
    throw unauthorized("Provide either a 6-digit authenticator code or a recovery code");
  }

  if (!completed) {
    throw unauthorized("MFA challenge verification failed");
  }

  // F-01 + F-07: Clear caller (ip, email) bucket, refund only caller's emailKey reservation,
  // and clear per-user MFA failure bucket ONLY after MFA completes cleanly.
  await Promise.all([
    clearLoginFailures(params.clientIp, completed.user_email),
    refundLoginEmailReservation(completed.user_email),
    clearRateLimitBucket(`mfa_fail:user:${completed.user_id}`),
  ]);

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
  assertClientIpForRateLimit(params.clientIp);

  // F-01: Atomically pre-reserve disable attempts per IP AND per account BEFORE verifying password/MFA.
  await enforceRateLimitBuckets(
    [
      { key: `mfa_disable:ip:${params.clientIp}`, limit: MFA_MAX_DISABLE_PER_IP },
      { key: `mfa_disable_fail:user:${actor.id}`, limit: MFA_MAX_DISABLE_FAILS_PER_USER },
    ],
    MFA_RATE_WINDOW_MS,
    "Too many MFA disable attempts. Please wait before trying again."
  );

  let row: DisableReadRow | undefined;
  try {
    const rows = await withTenantTransaction(tenant, (tx) =>
      tx.$queryRaw<DisableReadRow[]>`
        SELECT factor_id, encrypted_secret, key_version, last_used_step, password_hash, enabled
        FROM public.get_user_mfa_secret_for_disable(${actor.id})
      `
    );
    row = rows[0];
  } catch (err) {
    mapMfaSqlError(err);
  }
  if (!row || !row.enabled) {
    throw conflict("MFA is not currently enabled on this account", "MFA_NOT_ENABLED");
  }

  const passwordOk = await verifyPassword(params.password, row.password_hash);
  if (!passwordOk) {
    throw unauthorized("Current password is incorrect");
  }

  let usedStep: bigint | null = null;
  let recoveryHashes: string[] = [];

  if (params.code) {
    const secret = decryptTotpSecret(row.encrypted_secret, {
      userId: actor.id,
      factorId: row.factor_id,
      keyVersion: row.key_version,
    });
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
    recoveryHashes = hashRecoveryCodeCandidates(params.recoveryCode);
  } else {
    throw unauthorized("Provide either a 6-digit authenticator code or a recovery code");
  }

  try {
    const candidates = recoveryHashes.length > 0 ? recoveryHashes : [null];
    let disabled = false;
    let lastRecErr: unknown = null;
    for (const candidateHash of candidates) {
      try {
        await withTenantTransaction(tenant, async (tx) => {
          await tx.$executeRaw`
            SELECT public.disable_user_mfa(
              ${actor.id},
              ${row.factor_id},
              ${usedStep}::bigint,
              ${candidateHash}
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
        disabled = true;
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        if (candidateHash !== null && msg.includes("MFA_RECOVERY_INVALID")) {
          lastRecErr = err;
          continue;
        }
        throw err;
      }
    }
    if (!disabled && lastRecErr) {
      throw unauthorized("Invalid or already-used recovery code");
    }
    await clearRateLimitBucket(`mfa_disable_fail:user:${actor.id}`);
  } catch (err) {
    mapMfaSqlError(err);
  }
}
