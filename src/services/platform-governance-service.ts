import { createHash, hkdfSync, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withPlatformTransaction } from "@/lib/prisma";
import {
  AppError,
  badRequest,
  conflict,
  notFound,
  serviceUnavailable,
  unauthorized,
} from "@/lib/errors";
import { DUMMY_PASSWORD_HASH, verifyPassword } from "@/lib/password";
import {
  decryptTotpSecret,
  hashRecoveryCodeCandidates,
  verifyTotpCode,
} from "@/lib/totp";
import {
  PLATFORM_SESSION_TTL_SECONDS,
  assertStepUpFresh,
  generateOpaquePlatformToken,
  hashPlatformToken,
  readPlatformSessionTokenFromCookies,
  safeEqualHex,
  signPlatformSessionJwt,
  verifyPlatformSessionJwt,
  type AuthenticatedPlatformPrincipal,
  type PlatformRole,
} from "@/lib/platform-security/auth";
import {
  PLATFORM_FEATURE_CATALOG,
  isPlatformFeatureKey,
  type PlatformFeatureKey,
} from "@/lib/platform-security/catalog";
import {
  evaluateFeatureAccess,
  resolveActiveGovernanceEnv,
  type FeatureAccessDecision,
  type GovernanceEnvironment,
} from "@/lib/platform-security/feature-gate";

const MAX_OWNER_FAILED_LOGINS = 5;
const OWNER_LOCK_MINUTES = 15;
const MFA_CHALLENGE_AUDIENCE = "hos-platform-mfa-challenge";
const MFA_CHALLENGE_ISSUER = "hos-platform-control-plane";

function getMfaChallengeKey(): Uint8Array {
  const base = process.env.PLATFORM_SESSION_SECRET?.trim() || process.env.AUTH_SECRET?.trim();
  if (!base || base.length < 32) {
    throw serviceUnavailable("Platform auth key is not configured.", "PLATFORM_AUTH_MISCONFIGURED");
  }
  return new Uint8Array(
    hkdfSync(
      "sha256",
      Buffer.from(base, "utf8"),
      Buffer.from("hos-platform-mfa-challenge-salt-v1", "utf8"),
      Buffer.from("hos-platform-mfa-pre-session-hs256", "utf8"),
      32
    )
  );
}

function hashOptional(value: string | null | undefined): string | null {
  if (!value || !value.trim()) return null;
  return createHash("sha256").update(value.trim(), "utf8").digest("hex");
}

function sanitizeAuditDetails(details: Record<string, unknown>): Record<string, unknown> {
  const forbiddenKeyRe = /password|secret|token|otp|totp|recovery|key|hash/i;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (forbiddenKeyRe.test(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function recordPlatformAuditInTx(
  tx: Prisma.TransactionClient,
  input: {
    principalId: string | null;
    action: string;
    targetType: string;
    targetId?: string | null;
    outcome: "ALLOWED" | "DENIED" | "LOCKED";
    reason?: string | null;
    details?: Record<string, unknown>;
  }
) {
  const latest = await tx.platformAuditEvent.findFirst({
    orderBy: { seq: "desc" },
    select: { recordHash: true },
  });
  const prevHash = latest?.recordHash ?? "0".repeat(64);
  const safeDetails = sanitizeAuditDetails(input.details ?? {});
  const preimage = [
    prevHash,
    input.action,
    input.targetType,
    input.targetId ?? "",
    input.outcome,
    input.reason ?? "",
    JSON.stringify(safeDetails),
  ].join("|");
  const recordHash = createHash("sha256").update(preimage, "utf8").digest("hex");

  return tx.platformAuditEvent.create({
    data: {
      principalId: input.principalId,
      action: input.action.slice(0, 96),
      targetType: input.targetType.slice(0, 64),
      targetId: input.targetId?.slice(0, 128) ?? null,
      outcome: input.outcome,
      reason: input.reason ?? null,
      detailsJson: safeDetails as Prisma.InputJsonValue,
      prevHash,
      recordHash,
    },
  });
}

async function recordAnonymousPlatformAudit(input: {
  action: string;
  targetType: string;
  targetId?: string | null;
  outcome: "ALLOWED" | "DENIED" | "LOCKED";
  reason: string;
  details?: Record<string, unknown>;
}) {
  try {
    const id = `pa_${randomBytes(12).toString("hex")}`;
    const safe = JSON.stringify(sanitizeAuditDetails(input.details ?? {}));
    await prisma.$queryRaw`
      SELECT public.record_platform_anonymous_audit(
        ${id},
        ${input.action},
        ${input.targetType},
        ${input.targetId ?? null},
        ${input.outcome}::"PlatformAuditOutcome",
        ${input.reason},
        ${safe}::jsonb
      )
    `;
  } catch {
    // Do not leak DB errors on unauthenticated failure auditing.
  }
}

interface LookupPlatformOwnerRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: PlatformRole;
  status: "ACTIVE" | "LOCKED" | "DISABLED";
  session_version: number;
  totp_secret_enc: string | null;
  totp_key_version: number;
  totp_last_step: bigint | null;
  mfa_enrolled_at: Date | null;
  recovery_codes_json: unknown;
  passkey_credential_json: unknown;
  failed_login_count: number;
  locked_until: Date | null;
}

interface ReadSessionRow {
  session_id: string;
  principal_id: string;
  email: string;
  display_name: string;
  role: PlatformRole;
  status: "ACTIVE" | "LOCKED" | "DISABLED";
  session_version: number;
  mfa_enrolled_at: Date | null;
  passkey_count: number;
  step_up_verified_at: Date | null;
  expires_at: Date;
}

export async function getAuthenticatedPlatformPrincipal(
  rawCookieJwt?: string | null
): Promise<AuthenticatedPlatformPrincipal | null> {
  const token = rawCookieJwt ?? (await readPlatformSessionTokenFromCookies());
  const claims = await verifyPlatformSessionJwt(token);
  if (!claims) return null;

  const sessionHash = hashPlatformToken(claims.sid);
  const rows = await prisma.$queryRaw<ReadSessionRow[]>`
    SELECT * FROM public.read_platform_session_by_hash(${sessionHash})
  `;
  const row = rows[0];
  if (!row) return null;
  if (row.principal_id !== claims.sub || row.session_version !== claims.ver || row.role !== claims.role) {
    return null;
  }

  return {
    id: row.principal_id,
    sessionId: row.session_id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    sessionVersion: row.session_version,
    mfaEnrolled: Boolean(row.mfa_enrolled_at),
    passkeyCount: row.passkey_count ?? 0,
    stepUpVerifiedAt: row.step_up_verified_at ? new Date(row.step_up_verified_at) : null,
    expiresAt: new Date(row.expires_at),
  };
}

export async function requirePlatformPrincipal(
  rawCookieJwt?: string | null
): Promise<AuthenticatedPlatformPrincipal> {
  const principal = await getAuthenticatedPlatformPrincipal(rawCookieJwt);
  if (!principal) {
    throw unauthorized("Platform owner authentication required.");
  }
  return principal;
}

export async function requirePlatformOwner(
  rawCookieJwt?: string | null
): Promise<AuthenticatedPlatformPrincipal> {
  const principal = await requirePlatformPrincipal(rawCookieJwt);
  if (principal.role !== "PLATFORM_OWNER") {
    throw new AppError(403, "PLATFORM_OWNER_REQUIRED", "PLATFORM_OWNER authority is required.");
  }
  return principal;
}

/**
 * Step 1 of Platform Login: verifies password ONLY and issues a 5-minute MFA challenge token.
 * NEVER mints a privileged platform session before MFA verification succeeds.
 */
export async function beginPlatformOwnerLogin(emailRaw: string, password: string) {
  const email = emailRaw.trim().toLowerCase();
  const rows = await prisma.$queryRaw<LookupPlatformOwnerRow[]>`
    SELECT * FROM public.lookup_platform_owner_by_email(${email})
  `;
  const owner = rows[0];

  if (!owner || owner.status !== "ACTIVE") {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    await recordAnonymousPlatformAudit({
      action: "PLATFORM_LOGIN_FAILED",
      targetType: "PlatformOwner",
      outcome: "DENIED",
      reason: "Unknown or inactive platform principal.",
    });
    throw unauthorized("Invalid platform credentials.");
  }

  if (owner.locked_until && new Date(owner.locked_until).getTime() > Date.now()) {
    await recordAnonymousPlatformAudit({
      action: "PLATFORM_LOGIN_LOCKED",
      targetType: "PlatformOwner",
      targetId: owner.id,
      outcome: "LOCKED",
      reason: "Principal temporarily locked due to failed attempts.",
    });
    throw new AppError(403, "PLATFORM_LOCKED", "Platform account temporarily locked. Try again later.");
  }

  const ok = await verifyPassword(password, owner.password_hash);
  if (!ok) {
    await withPlatformTransaction(owner.id, async (tx) => {
      const nextFails = owner.failed_login_count + 1;
      const shouldLock = nextFails >= MAX_OWNER_FAILED_LOGINS;
      await tx.platformOwner.update({
        where: { id: owner.id },
        data: {
          failedLoginCount: nextFails,
          ...(shouldLock
            ? { lockedUntil: new Date(Date.now() + OWNER_LOCK_MINUTES * 60_000) }
            : {}),
        },
      });
      await recordPlatformAuditInTx(tx, {
        principalId: owner.id,
        action: shouldLock ? "PLATFORM_ACCOUNT_LOCKED" : "PLATFORM_LOGIN_FAILED",
        targetType: "PlatformOwner",
        targetId: owner.id,
        outcome: shouldLock ? "LOCKED" : "DENIED",
        reason: "Invalid password.",
      });
    });
    throw unauthorized("Invalid platform credentials.");
  }

  if (!owner.totp_secret_enc || !owner.mfa_enrolled_at) {
    await recordAnonymousPlatformAudit({
      action: "PLATFORM_LOGIN_DENIED_NO_MFA",
      targetType: "PlatformOwner",
      targetId: owner.id,
      outcome: "DENIED",
      reason: "Platform owner account requires enrolled MFA before login.",
    });
    throw new AppError(403, "PLATFORM_MFA_REQUIRED", "Platform owner MFA enrollment is mandatory.");
  }

  const challengeToken = await new SignJWT({
    email: owner.email,
    ver: owner.session_version,
    purpose: "mfa_verify",
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(MFA_CHALLENGE_ISSUER)
    .setAudience(MFA_CHALLENGE_AUDIENCE)
    .setSubject(owner.id)
    .setJti(randomBytes(12).toString("hex"))
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(getMfaChallengeKey());

  return {
    mfaRequired: true as const,
    challengeToken,
    expiresInSeconds: 300,
  };
}

function verifyRecoveryCodeAgainstStored(
  rawCode: string,
  stored: unknown
): { matchedIndex: number; list: Array<{ hash: string; usedAt: string | null }> } {
  const list = Array.isArray(stored)
    ? (stored as Array<{ hash: string; usedAt: string | null }>)
    : [];
  const candidates = hashRecoveryCodeCandidates(rawCode);
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item || item.usedAt || typeof item.hash !== "string") continue;
    if (candidates.some((cand) => safeEqualHex(cand, item.hash))) {
      return { matchedIndex: i, list };
    }
  }
  return { matchedIndex: -1, list };
}

async function verifyOwnerSecondFactor(
  owner: LookupPlatformOwnerRow,
  input: { totpCode?: string; recoveryCode?: string }
): Promise<{ ok: boolean; newStep?: bigint; updatedRecoveryJson?: Array<{ hash: string; usedAt: string | null }> }> {
  if (input.totpCode && owner.totp_secret_enc) {
    const secret = decryptTotpSecret(owner.totp_secret_enc, {
      userId: owner.id,
      factorId: `platform_${owner.id}`,
      keyVersion: owner.totp_key_version,
    });
    const res = verifyTotpCode(secret, input.totpCode, {
      lastUsedStep: owner.totp_last_step,
    });
    if (res.valid && res.matchedStep !== null) {
      return { ok: true, newStep: res.matchedStep };
    }
    return { ok: false };
  }
  if (input.recoveryCode) {
    const { matchedIndex, list } = verifyRecoveryCodeAgainstStored(
      input.recoveryCode,
      owner.recovery_codes_json
    );
    if (matchedIndex >= 0) {
      const updated = list.map((item, idx) =>
        idx === matchedIndex ? { ...item, usedAt: new Date().toISOString() } : item
      );
      return { ok: true, updatedRecoveryJson: updated };
    }
  }
  return { ok: false };
}

/**
 * Step 2 of Platform Login: verifies TOTP or single-use recovery code, then mints a 30m session.
 */
export async function completePlatformMfaLogin(input: {
  challengeToken: string;
  totpCode?: string;
  recoveryCode?: string;
  deviceLabel?: string;
  userAgent?: string | null;
  ip?: string | null;
}) {
  let principalId: string;
  let challengeEmail: string;
  let challengeVer: number;
  try {
    const { payload } = await jwtVerify(input.challengeToken, getMfaChallengeKey(), {
      issuer: MFA_CHALLENGE_ISSUER,
      audience: MFA_CHALLENGE_AUDIENCE,
      algorithms: ["HS256"],
    });
    if (payload.purpose !== "mfa_verify" || typeof payload.sub !== "string" || typeof payload.email !== "string" || typeof payload.ver !== "number") {
      throw new Error("Invalid challenge claims");
    }
    principalId = payload.sub;
    challengeEmail = payload.email;
    challengeVer = payload.ver;
  } catch {
    throw unauthorized("Platform MFA challenge is invalid or expired.");
  }

  const rows = await prisma.$queryRaw<LookupPlatformOwnerRow[]>`
    SELECT * FROM public.lookup_platform_owner_by_email(${challengeEmail})
  `;
  const owner = rows[0];
  if (!owner || owner.id !== principalId || owner.status !== "ACTIVE" || owner.session_version !== challengeVer) {
    throw unauthorized("Platform MFA challenge is no longer valid.");
  }

  const second = await verifyOwnerSecondFactor(owner, input);
  if (!second.ok) {
    await withPlatformTransaction(owner.id, async (tx) => {
      const nextFails = owner.failed_login_count + 1;
      const shouldLock = nextFails >= MAX_OWNER_FAILED_LOGINS;
      await tx.platformOwner.update({
        where: { id: owner.id },
        data: {
          failedLoginCount: nextFails,
          ...(shouldLock
            ? { lockedUntil: new Date(Date.now() + OWNER_LOCK_MINUTES * 60_000) }
            : {}),
        },
      });
      await recordPlatformAuditInTx(tx, {
        principalId: owner.id,
        action: shouldLock ? "PLATFORM_ACCOUNT_LOCKED" : "PLATFORM_MFA_FAILED",
        targetType: "PlatformOwner",
        targetId: owner.id,
        outcome: shouldLock ? "LOCKED" : "DENIED",
        reason: "Invalid MFA code during platform sign-in.",
      });
    });
    throw unauthorized("Invalid MFA verification code.");
  }

  const opaqueSid = generateOpaquePlatformToken();
  const expiresAt = new Date(Date.now() + PLATFORM_SESSION_TTL_SECONDS * 1000);
  const now = new Date();

  const session = await withPlatformTransaction(owner.id, async (tx) => {
    await tx.platformOwner.update({
      where: { id: owner.id },
      data: {
        failedLoginCount: 0,
        lockedUntil: null,
        ...(second.newStep !== undefined ? { totpLastStep: second.newStep } : {}),
        ...(second.updatedRecoveryJson
          ? { recoveryCodesJson: second.updatedRecoveryJson as Prisma.InputJsonValue }
          : {}),
      },
    });
    const created = await tx.platformSession.create({
      data: {
        principalId: owner.id,
        tokenHash: opaqueSid.hash,
        deviceLabel: input.deviceLabel?.slice(0, 80) || "Platform Console",
        userAgentHash: hashOptional(input.userAgent),
        ipHash: hashOptional(input.ip),
        stepUpVerifiedAt: now,
        expiresAt,
      },
    });
    await recordPlatformAuditInTx(tx, {
      principalId: owner.id,
      action: input.recoveryCode ? "PLATFORM_LOGIN_RECOVERY_CODE" : "PLATFORM_LOGIN_MFA_SUCCEEDED",
      targetType: "PlatformSession",
      targetId: created.id,
      outcome: "ALLOWED",
    });
    return created;
  });

  const jwt = await signPlatformSessionJwt({
    sub: owner.id,
    sid: opaqueSid.raw,
    role: owner.role,
    ver: owner.session_version,
  });

  return {
    jwt,
    principal: {
      id: owner.id,
      sessionId: session.id,
      email: owner.email,
      displayName: owner.display_name,
      role: owner.role,
      expiresAt,
    },
  };
}

export async function stepUpPlatformSession(
  principal: AuthenticatedPlatformPrincipal,
  input: { totpCode?: string; recoveryCode?: string }
) {
  const rows = await prisma.$queryRaw<LookupPlatformOwnerRow[]>`
    SELECT * FROM public.lookup_platform_owner_by_email(${principal.email})
  `;
  const owner = rows[0];
  if (!owner || owner.id !== principal.id || owner.status !== "ACTIVE") {
    throw unauthorized("Platform principal unavailable.");
  }

  const second = await verifyOwnerSecondFactor(owner, input);
  if (!second.ok) {
    await withPlatformTransaction(principal.id, (tx) =>
      recordPlatformAuditInTx(tx, {
        principalId: principal.id,
        action: "PLATFORM_STEP_UP_FAILED",
        targetType: "PlatformSession",
        targetId: principal.sessionId,
        outcome: "DENIED",
        reason: "Invalid step-up MFA code.",
      })
    );
    throw unauthorized("Invalid step-up verification code.");
  }

  const now = new Date();
  await withPlatformTransaction(principal.id, async (tx) => {
    await tx.platformOwner.update({
      where: { id: owner.id },
      data: {
        ...(second.newStep !== undefined ? { totpLastStep: second.newStep } : {}),
        ...(second.updatedRecoveryJson
          ? { recoveryCodesJson: second.updatedRecoveryJson as Prisma.InputJsonValue }
          : {}),
      },
    });
    await tx.platformSession.update({
      where: { id: principal.sessionId },
      data: { stepUpVerifiedAt: now },
    });
    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: "PLATFORM_STEP_UP_VERIFIED",
      targetType: "PlatformSession",
      targetId: principal.sessionId,
      outcome: "ALLOWED",
    });
  });

  return { stepUpVerifiedAt: now.toISOString() };
}

export async function revokePlatformSession(
  principal: AuthenticatedPlatformPrincipal,
  targetSessionId: string
) {
  return withPlatformTransaction(principal.id, async (tx) => {
    const existing = await tx.platformSession.findUnique({
      where: { id: targetSessionId },
      select: { id: true, principalId: true, revokedAt: true },
    });
    if (!existing) throw notFound("Platform session not found.");
    if (existing.principalId !== principal.id && principal.role !== "PLATFORM_OWNER") {
      throw new AppError(403, "FORBIDDEN", "Cannot revoke another principal's session.");
    }
    if (!existing.revokedAt) {
      await tx.platformSession.update({
        where: { id: targetSessionId },
        data: { revokedAt: new Date() },
      });
    }
    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: "PLATFORM_SESSION_REVOKED",
      targetType: "PlatformSession",
      targetId: targetSessionId,
      outcome: "ALLOWED",
    });
    return { revoked: true, sessionId: targetSessionId };
  });
}

export async function listPlatformGovernanceOverview(
  principal: AuthenticatedPlatformPrincipal
) {
  return withPlatformTransaction(principal.id, async (tx) => {
    const [policies, lockdown, approvals, auditEvents, sessions] = await Promise.all([
      tx.platformFeaturePolicy.findMany({ orderBy: { featureKey: "asc" } }),
      tx.platformGlobalLockdown.findUnique({ where: { id: 1 } }),
      tx.platformApprovalRequest.findMany({
        orderBy: { createdAt: "desc" },
        take: 50,
        include: {
          requester: { select: { id: true, displayName: true, role: true } },
          approver: { select: { id: true, displayName: true, role: true } },
        },
      }),
      tx.platformAuditEvent.findMany({
        orderBy: { seq: "desc" },
        take: 100,
        select: {
          id: true,
          seq: true,
          principalId: true,
          action: true,
          targetType: true,
          targetId: true,
          outcome: true,
          reason: true,
          prevHash: true,
          recordHash: true,
          createdAt: true,
        },
      }),
      tx.platformSession.findMany({
        where: { principalId: principal.id, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          deviceLabel: true,
          stepUpVerifiedAt: true,
          expiresAt: true,
          createdAt: true,
        },
      }),
    ]);

    const policyMap = new Map(policies.map((p) => [p.featureKey, p]));
    const features = PLATFORM_FEATURE_CATALOG.map((def) => {
      const row = policyMap.get(def.featureKey);
      return {
        ...def,
        version: row?.version ?? 1,
        releaseGateApproved: row?.releaseGateApproved ?? false,
        devEnabled: row?.devEnabled ?? false,
        demoEnabled: row?.demoEnabled ?? false,
        pilotEnabled: row?.pilotEnabled ?? false,
        prodEnabled: row?.prodEnabled ?? false,
        killSwitchActive: row?.killSwitchActive ?? false,
        allowedOrgIds: Array.isArray(row?.allowedOrgIdsJson) ? (row?.allowedOrgIdsJson as string[]) : [],
        allowedRoles: Array.isArray(row?.allowedRolesJson) ? (row?.allowedRolesJson as string[]) : [],
        reviewExpiresAt: row?.reviewExpiresAt?.toISOString() ?? null,
        clinicalApprovalRef: row?.clinicalApprovalRef ?? null,
        regulatoryApprovalRef: row?.regulatoryApprovalRef ?? null,
      };
    });

    return {
      principal: {
        id: principal.id,
        email: principal.email,
        displayName: principal.displayName,
        role: principal.role,
        mfaEnrolled: principal.mfaEnrolled,
        passkeyCount: principal.passkeyCount,
        stepUpVerifiedAt: principal.stepUpVerifiedAt?.toISOString() ?? null,
        expiresAt: principal.expiresAt.toISOString(),
        clinicalDataAccess: false as const,
      },
      lockdown: {
        active: lockdown?.active ?? false,
        reason: lockdown?.reason ?? null,
        activatedAt: lockdown?.activatedAt?.toISOString() ?? null,
        version: lockdown?.version ?? 1,
      },
      features,
      approvals: approvals.map((a) => ({
        ...a,
        expiresAt: a.expiresAt.toISOString(),
        decidedAt: a.decidedAt?.toISOString() ?? null,
        executedAt: a.executedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
      auditEvents: auditEvents.map((e) => ({
        ...e,
        seq: e.seq.toString(),
        createdAt: e.createdAt.toISOString(),
      })),
      sessions: sessions.map((s) => ({
        ...s,
        stepUpVerifiedAt: s.stepUpVerifiedAt?.toISOString() ?? null,
        expiresAt: s.expiresAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
        current: s.id === principal.sessionId,
      })),
    };
  });
}

export async function updatePlatformFeaturePolicy(
  principal: AuthenticatedPlatformPrincipal,
  featureKey: string,
  input: {
    version: number;
    devEnabled?: boolean;
    demoEnabled?: boolean;
    pilotEnabled?: boolean;
    prodEnabled?: boolean;
    killSwitchActive?: boolean;
    allowedOrgIds?: string[];
    allowedRoles?: string[];
    reviewExpiresAt?: string | null;
    reason: string;
  }
) {
  if (!isPlatformFeatureKey(featureKey)) {
    throw badRequest(`Unknown innovation feature key: ${featureKey}`);
  }
  assertStepUpFresh(principal);

  return withPlatformTransaction(principal.id, async (tx) => {
    const existing = await tx.platformFeaturePolicy.findUnique({ where: { featureKey } });
    if (!existing) throw notFound("Feature policy row not found.");
    if (existing.version !== input.version) {
      throw conflict("Feature policy changed concurrently; refresh and retry.", "VERSION_CONFLICT");
    }

    // Hard zero-trust barrier: enabling prod requires pre-approved release gate & refs (cannot be bypassed by owner!)
    if (input.prodEnabled === true) {
      const clinicalOk =
        !existing.clinicalValidationRequired ||
        Boolean(existing.clinicalApprovalRef && existing.clinicalApprovalRef.trim().length >= 5);
      const regulatoryOk =
        !existing.regulatoryGateRequired ||
        Boolean(existing.regulatoryApprovalRef && existing.regulatoryApprovalRef.trim().length >= 5);
      if (!existing.releaseGateApproved || !clinicalOk || !regulatoryOk) {
        await recordPlatformAuditInTx(tx, {
          principalId: principal.id,
          action: "PLATFORM_FEATURE_PROD_ENABLE_BLOCKED",
          targetType: "PlatformFeaturePolicy",
          targetId: featureKey,
          outcome: "DENIED",
          reason: "Attempted prod activation without satisfied clinical/regulatory release gate.",
        });
        throw new AppError(
          403,
          "RELEASE_GATE_REQUIRED",
          "Cannot enable feature in production until clinical & regulatory release gates are independently approved."
        );
      }
    }

    const nextKillSwitch = input.killSwitchActive ?? existing.killSwitchActive;
    const updated = await tx.platformFeaturePolicy.update({
      where: { featureKey },
      data: {
        ...(input.devEnabled !== undefined ? { devEnabled: input.devEnabled } : {}),
        ...(input.demoEnabled !== undefined ? { demoEnabled: input.demoEnabled } : {}),
        ...(input.pilotEnabled !== undefined
          ? { pilotEnabled: nextKillSwitch ? false : input.pilotEnabled }
          : nextKillSwitch
            ? { pilotEnabled: false }
            : {}),
        ...(input.prodEnabled !== undefined
          ? { prodEnabled: nextKillSwitch ? false : input.prodEnabled }
          : nextKillSwitch
            ? { prodEnabled: false }
            : {}),
        killSwitchActive: nextKillSwitch,
        ...(input.allowedOrgIds !== undefined
          ? { allowedOrgIdsJson: input.allowedOrgIds as Prisma.InputJsonValue }
          : {}),
        ...(input.allowedRoles !== undefined
          ? { allowedRolesJson: input.allowedRoles as Prisma.InputJsonValue }
          : {}),
        ...(input.reviewExpiresAt !== undefined
          ? { reviewExpiresAt: input.reviewExpiresAt ? new Date(input.reviewExpiresAt) : null }
          : {}),
        updatedByPrincipalId: principal.id,
        version: { increment: 1 },
      },
    });

    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: input.killSwitchActive === true ? "PLATFORM_KILL_SWITCH_ACTIVATED" : "PLATFORM_FEATURE_POLICY_UPDATED",
      targetType: "PlatformFeaturePolicy",
      targetId: featureKey,
      outcome: "ALLOWED",
      reason: input.reason,
      details: { version: updated.version, killSwitchActive: updated.killSwitchActive },
    });

    return updated;
  });
}

export async function setPlatformGlobalLockdown(
  principal: AuthenticatedPlatformPrincipal,
  input: { active: boolean; reason: string; approvalRequestId?: string }
) {
  assertStepUpFresh(principal);

  return withPlatformTransaction(principal.id, async (tx) => {
    if (!input.active) {
      // Lifting emergency lockdown strictly requires an independent APPROVED dual-approval request.
      if (!input.approvalRequestId) {
        throw new AppError(
          403,
          "DUAL_APPROVAL_REQUIRED",
          "Releasing global emergency lockdown requires an approved dual-approval request."
        );
      }
      const approval = await tx.platformApprovalRequest.findUnique({
        where: { id: input.approvalRequestId },
      });
      if (
        !approval ||
        approval.actionType !== "RELEASE_GLOBAL_LOCKDOWN" ||
        approval.status !== "APPROVED" ||
        !approval.approverPrincipalId ||
        approval.approverPrincipalId === approval.requesterPrincipalId ||
        approval.expiresAt.getTime() <= Date.now()
      ) {
        throw new AppError(
          403,
          "DUAL_APPROVAL_REQUIRED",
          "Valid, non-expired, dual-approved RELEASE_GLOBAL_LOCKDOWN request required."
        );
      }
      await tx.platformApprovalRequest.update({
        where: { id: approval.id },
        data: { status: "EXECUTED", executedAt: new Date() },
      });
    }

    const updated = await tx.platformGlobalLockdown.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        active: input.active,
        reason: input.reason,
        activatedById: principal.id,
        activatedAt: input.active ? new Date() : null,
        version: 1,
      },
      update: {
        active: input.active,
        reason: input.reason,
        activatedById: principal.id,
        activatedAt: input.active ? new Date() : null,
        version: { increment: 1 },
      },
    });

    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: input.active ? "PLATFORM_GLOBAL_LOCKDOWN_ON" : "PLATFORM_GLOBAL_LOCKDOWN_OFF",
      targetType: "PlatformGlobalLockdown",
      targetId: "1",
      outcome: "ALLOWED",
      reason: input.reason,
    });
    return updated;
  });
}

export async function createPlatformApprovalRequest(
  principal: AuthenticatedPlatformPrincipal,
  input: {
    actionType: string;
    targetFeatureKey?: PlatformFeatureKey;
    payloadJson: Record<string, unknown>;
    reason: string;
    expiresInHours: number;
  }
) {
  assertStepUpFresh(principal);
  return withPlatformTransaction(principal.id, async (tx) => {
    const created = await tx.platformApprovalRequest.create({
      data: {
        actionType: input.actionType,
        targetFeatureKey: input.targetFeatureKey ?? null,
        payloadJson: sanitizeAuditDetails(input.payloadJson) as Prisma.InputJsonValue,
        reason: input.reason,
        requesterPrincipalId: principal.id,
        expiresAt: new Date(Date.now() + input.expiresInHours * 3_600_000),
      },
    });
    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: "PLATFORM_APPROVAL_REQUESTED",
      targetType: "PlatformApprovalRequest",
      targetId: created.id,
      outcome: "ALLOWED",
      reason: input.reason,
    });
    return created;
  });
}

export async function decidePlatformApprovalRequest(
  principal: AuthenticatedPlatformPrincipal,
  approvalId: string,
  input: { decision: "APPROVED" | "REJECTED"; decisionNote: string }
) {
  assertStepUpFresh(principal);
  return withPlatformTransaction(principal.id, async (tx) => {
    const existing = await tx.platformApprovalRequest.findUnique({ where: { id: approvalId } });
    if (!existing) throw notFound("Approval request not found.");
    if (existing.status !== "PENDING") {
      throw conflict("Approval request is already resolved.", "APPROVAL_NOT_PENDING");
    }
    if (existing.expiresAt.getTime() <= Date.now()) {
      await tx.platformApprovalRequest.update({
        where: { id: approvalId },
        data: { status: "EXPIRED" },
      });
      throw conflict("Approval request has expired.", "APPROVAL_EXPIRED");
    }
    if (existing.requesterPrincipalId === principal.id) {
      await recordPlatformAuditInTx(tx, {
        principalId: principal.id,
        action: "PLATFORM_SELF_APPROVAL_BLOCKED",
        targetType: "PlatformApprovalRequest",
        targetId: approvalId,
        outcome: "DENIED",
        reason: "Requester cannot approve their own privileged change request.",
      });
      throw new AppError(
        403,
        "SELF_APPROVAL_FORBIDDEN",
        "Dual-approval invariant: requester cannot approve or reject their own request."
      );
    }

    const updated = await tx.platformApprovalRequest.update({
      where: { id: approvalId },
      data: {
        status: input.decision,
        approverPrincipalId: principal.id,
        decisionNote: input.decisionNote,
        decidedAt: new Date(),
      },
    });

    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: `PLATFORM_APPROVAL_${input.decision}`,
      targetType: "PlatformApprovalRequest",
      targetId: approvalId,
      outcome: "ALLOWED",
      reason: input.decisionNote,
    });
    return updated;
  });
}

interface GateRpcRow {
  feature_key: string;
  clinical_validation_required: boolean;
  regulatory_gate_required: boolean;
  release_gate_approved: boolean;
  dev_enabled: boolean;
  demo_enabled: boolean;
  pilot_enabled: boolean;
  prod_enabled: boolean;
  kill_switch_active: boolean;
  allowed_org_ids_json: unknown;
  allowed_roles_json: unknown;
  review_expires_at: Date | null;
  clinical_approval_ref: string | null;
  regulatory_approval_ref: string | null;
  global_lockdown_active: boolean;
  global_lockdown_reason: string | null;
}

/**
 * Server-side 3-control Feature Access Gateway backed by narrow SECURITY DEFINER RPC.
 * Fails closed (`allowed: false`) on missing policy, DB error, lockdown, or unapproved gate.
 */
export async function checkServerPlatformFeatureGate(params: {
  featureKey: string;
  env?: GovernanceEnvironment;
  organizationId?: string | null;
  actorRole?: string | null;
}): Promise<FeatureAccessDecision> {
  const env = params.env ?? resolveActiveGovernanceEnv();
  try {
    const rows = await prisma.$queryRaw<GateRpcRow[]>`
      SELECT * FROM public.evaluate_platform_feature_gate(${params.featureKey})
    `;
    const row = rows[0];
    if (!row) {
      return evaluateFeatureAccess({
        featureKey: params.featureKey,
        env,
        organizationId: params.organizationId,
        actorRole: params.actorRole,
        globalLockdownActive: false,
        policy: null,
      });
    }
    return evaluateFeatureAccess({
      featureKey: params.featureKey,
      env,
      organizationId: params.organizationId,
      actorRole: params.actorRole,
      globalLockdownActive: row.global_lockdown_active,
      globalLockdownReason: row.global_lockdown_reason,
      policy: {
        featureKey: row.feature_key,
        clinicalValidationRequired: row.clinical_validation_required,
        regulatoryGateRequired: row.regulatory_gate_required,
        releaseGateApproved: row.release_gate_approved,
        devEnabled: row.dev_enabled,
        demoEnabled: row.demo_enabled,
        pilotEnabled: row.pilot_enabled,
        prodEnabled: row.prod_enabled,
        killSwitchActive: row.kill_switch_active,
        allowedOrgIds: Array.isArray(row.allowed_org_ids_json)
          ? (row.allowed_org_ids_json as string[])
          : [],
        allowedRoles: Array.isArray(row.allowed_roles_json)
          ? (row.allowed_roles_json as string[])
          : [],
        reviewExpiresAt: row.review_expires_at ? new Date(row.review_expires_at) : null,
        clinicalApprovalRef: row.clinical_approval_ref,
        regulatoryApprovalRef: row.regulatory_approval_ref,
      },
    });
  } catch {
    return evaluateFeatureAccess({
      featureKey: params.featureKey,
      env,
      organizationId: params.organizationId,
      actorRole: params.actorRole,
      globalLockdownActive: true,
      globalLockdownReason: "Governance evaluation unavailable (fail-closed).",
      policy: null,
    });
  }
}
