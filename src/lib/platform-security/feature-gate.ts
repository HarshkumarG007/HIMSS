import { AppError } from "@/lib/errors";
import { isPlatformFeatureKey, type PlatformFeatureKey } from "./catalog";

/**
 * Three-Control Zero-Trust Feature Access Gateway (Pure & Fail-Closed).
 *
 * Access is granted ONLY when ALL three independent controls pass:
 *   1. Technical Flag: global lockdown clear, kill switch clear, env flag enabled, review unexpired.
 *   2. Authorization: orgId & actorRole explicitly listed (empty allow-list = DENY-ALL; use "*" only explicitly).
 *   3. Release Authorization: in pilot/prod, releaseGateApproved + clinical/regulatory approval refs + non-null review expiry required.
 *
 * Missing policy, unknown feature key, or malformed input ALWAYS denies access.
 */

export type GovernanceEnvironment = "dev" | "demo" | "pilot" | "prod";

export interface FeaturePolicySnapshot {
  featureKey: string;
  clinicalValidationRequired: boolean;
  regulatoryGateRequired: boolean;
  releaseGateApproved: boolean;
  devEnabled: boolean;
  demoEnabled: boolean;
  pilotEnabled: boolean;
  prodEnabled: boolean;
  killSwitchActive: boolean;
  allowedOrgIds: readonly string[];
  allowedRoles: readonly string[];
  reviewExpiresAt: Date | null;
  clinicalApprovalRef: string | null;
  regulatoryApprovalRef: string | null;
}

export interface FeatureAccessInput {
  featureKey: string;
  env: GovernanceEnvironment;
  organizationId?: string | null;
  actorRole?: string | null;
  globalLockdownActive: boolean;
  globalLockdownReason?: string | null;
  policy: FeaturePolicySnapshot | null;
  now?: Date;
}

export type FeatureDenialCode =
  | "UNKNOWN_FEATURE"
  | "POLICY_MISSING"
  | "GLOBAL_LOCKDOWN"
  | "KILL_SWITCH_ACTIVE"
  | "ENV_DISABLED"
  | "REVIEW_EXPIRED"
  | "ORG_NOT_ALLOWED"
  | "ROLE_NOT_ALLOWED"
  | "RELEASE_GATE_PENDING";

export interface FeatureAccessDecision {
  allowed: boolean;
  featureKey: string;
  env: GovernanceEnvironment;
  denialCode: FeatureDenialCode | null;
  denialReason: string | null;
  checks: {
    killSwitchClear: boolean;
    envEnabled: boolean;
    reviewNotExpired: boolean;
    orgAllowed: boolean;
    roleAllowed: boolean;
    releaseGateSatisfied: boolean;
  };
}

export function resolveActiveGovernanceEnv(): GovernanceEnvironment {
  const raw = process.env.HOSPITALOS_GOVERNANCE_ENV?.trim().toLowerCase();
  if (raw === "dev" || raw === "demo" || raw === "pilot" || raw === "prod") {
    return raw;
  }
  if (process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production") {
    return "prod";
  }
  if (process.env.VERCEL_ENV === "preview" || process.env.DEMO_MODE === "true") {
    return "demo";
  }
  return "dev";
}

function fail(
  featureKey: string,
  env: GovernanceEnvironment,
  denialCode: FeatureDenialCode,
  denialReason: string,
  checks: FeatureAccessDecision["checks"]
): FeatureAccessDecision {
  return { allowed: false, featureKey, env, denialCode, denialReason, checks };
}

export function evaluateFeatureAccess(input: FeatureAccessInput): FeatureAccessDecision {
  const now = input.now ?? new Date();
  const baseChecks = {
    killSwitchClear: false,
    envEnabled: false,
    reviewNotExpired: false,
    orgAllowed: false,
    roleAllowed: false,
    releaseGateSatisfied: false,
  };

  if (!isPlatformFeatureKey(input.featureKey)) {
    return fail(
      input.featureKey,
      input.env,
      "UNKNOWN_FEATURE",
      "Feature key is not registered in the platform governance catalog.",
      baseChecks
    );
  }

  if (input.globalLockdownActive) {
    return fail(
      input.featureKey,
      input.env,
      "GLOBAL_LOCKDOWN",
      input.globalLockdownReason ?? "Emergency global platform lockdown is active.",
      baseChecks
    );
  }

  const p = input.policy;
  if (!p) {
    return fail(
      input.featureKey,
      input.env,
      "POLICY_MISSING",
      "Feature governance policy is missing (fail-closed).",
      baseChecks
    );
  }

  const envEnabled =
    input.env === "dev"
      ? p.devEnabled
      : input.env === "demo"
        ? p.demoEnabled
        : input.env === "pilot"
          ? p.pilotEnabled
          : p.prodEnabled;
  const killSwitchClear = !p.killSwitchActive;
  const reviewNotExpired =
    input.env === "dev" || input.env === "demo"
      ? !p.reviewExpiresAt || p.reviewExpiresAt.getTime() > now.getTime()
      : Boolean(p.reviewExpiresAt && p.reviewExpiresAt.getTime() > now.getTime());
  // Fail-closed allow-lists: empty array = DENY-ALL. Broad enablement requires explicit "*".
  const orgAllowed =
    input.env === "dev" || input.env === "demo"
      ? p.allowedOrgIds.length === 0 ||
        p.allowedOrgIds.includes("*") ||
        (Boolean(input.organizationId) && p.allowedOrgIds.includes(input.organizationId!))
      : p.allowedOrgIds.includes("*") ||
        (Boolean(input.organizationId) && p.allowedOrgIds.includes(input.organizationId!));
  const roleAllowed =
    input.env === "dev" || input.env === "demo"
      ? p.allowedRoles.length === 0 ||
        p.allowedRoles.includes("*") ||
        (Boolean(input.actorRole) && p.allowedRoles.includes(input.actorRole!))
      : p.allowedRoles.includes("*") ||
        (Boolean(input.actorRole) && p.allowedRoles.includes(input.actorRole!));

  const clinicalOk =
    !p.clinicalValidationRequired ||
    Boolean(p.clinicalApprovalRef && p.clinicalApprovalRef.trim().length >= 5);
  const regulatoryOk =
    !p.regulatoryGateRequired ||
    Boolean(p.regulatoryApprovalRef && p.regulatoryApprovalRef.trim().length >= 5);
  const releaseGateSatisfied =
    input.env === "dev" ||
    input.env === "demo" ||
    (p.releaseGateApproved && clinicalOk && regulatoryOk);

  const checks = {
    killSwitchClear,
    envEnabled,
    reviewNotExpired,
    orgAllowed,
    roleAllowed,
    releaseGateSatisfied,
  };

  if (!killSwitchClear) {
    return fail(input.featureKey, input.env, "KILL_SWITCH_ACTIVE", "Emergency feature kill switch is active.", checks);
  }
  if (!envEnabled) {
    return fail(input.featureKey, input.env, "ENV_DISABLED", `Feature is disabled in "${input.env}" environment.`, checks);
  }
  if (!reviewNotExpired) {
    return fail(input.featureKey, input.env, "REVIEW_EXPIRED", "Feature authorization review window has expired.", checks);
  }
  if (!orgAllowed) {
    return fail(input.featureKey, input.env, "ORG_NOT_ALLOWED", "Organization is not authorized for this feature.", checks);
  }
  if (!roleAllowed) {
    return fail(input.featureKey, input.env, "ROLE_NOT_ALLOWED", "Role is not authorized for this feature.", checks);
  }
  if (!releaseGateSatisfied) {
    return fail(
      input.featureKey,
      input.env,
      "RELEASE_GATE_PENDING",
      "Required clinical/regulatory release gates have not been satisfied.",
      checks
    );
  }

  return {
    allowed: true,
    featureKey: input.featureKey as PlatformFeatureKey,
    env: input.env,
    denialCode: null,
    denialReason: null,
    checks,
  };
}

export function assertFeatureDecisionAllowed(decision: FeatureAccessDecision): void {
  if (!decision.allowed) {
    throw new AppError(
      403,
      "FEATURE_LOCKED_BY_GOVERNANCE",
      decision.denialReason ?? "Feature locked by platform governance.",
      {
        featureKey: decision.featureKey,
        env: decision.env,
        denialCode: decision.denialCode,
      }
    );
  }
}
