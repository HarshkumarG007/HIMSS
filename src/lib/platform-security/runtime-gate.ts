import { serviceUnavailable } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import type { PlatformFeatureKey } from "./catalog";
import {
  assertFeatureDecisionAllowed,
  evaluateFeatureAccess,
  resolveActiveGovernanceEnv,
  type FeaturePolicySnapshot,
} from "./feature-gate";

interface GateRow {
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

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/**
 * Fail-closed runtime governance gate invoked from hospital API routes/services.
 * Runs exclusively via hospital `hims_app`'s single permitted read-only RPC:
 * `public.evaluate_platform_feature_gate(text)` — ZERO Platform* table grants needed!
 */
export async function assertHospitalFeatureEnabled(
  featureKey: PlatformFeatureKey,
  ctx?: { organizationId?: string | null; actorRole?: string | null }
): Promise<void> {
  const env = resolveActiveGovernanceEnv();
  let rows: GateRow[];
  try {
    rows = await prisma.$queryRaw<GateRow[]>`
      SELECT
        feature_key,
        clinical_validation_required,
        regulatory_gate_required,
        release_gate_approved,
        dev_enabled,
        demo_enabled,
        pilot_enabled,
        prod_enabled,
        kill_switch_active,
        allowed_org_ids_json,
        allowed_roles_json,
        review_expires_at,
        clinical_approval_ref,
        regulatory_approval_ref,
        global_lockdown_active,
        global_lockdown_reason
      FROM public.evaluate_platform_feature_gate(${featureKey})
    `;
  } catch {
    throw serviceUnavailable(
      "Feature governance gate unavailable (fail-closed).",
      "FEATURE_GATE_UNAVAILABLE"
    );
  }
  const row = rows[0];
  if (!row || typeof row.feature_key !== "string") {
    assertFeatureDecisionAllowed(
      evaluateFeatureAccess({
        featureKey,
        env,
        organizationId: ctx?.organizationId ?? null,
        actorRole: ctx?.actorRole ?? null,
        globalLockdownActive: false,
        policy: null,
      })
    );
    return;
  }

  const policy: FeaturePolicySnapshot = {
    featureKey: row.feature_key,
    clinicalValidationRequired: row.clinical_validation_required,
    regulatoryGateRequired: row.regulatory_gate_required,
    releaseGateApproved: row.release_gate_approved,
    devEnabled: row.dev_enabled,
    demoEnabled: row.demo_enabled,
    pilotEnabled: row.pilot_enabled,
    prodEnabled: row.prod_enabled,
    killSwitchActive: row.kill_switch_active,
    allowedOrgIds: asStringArray(row.allowed_org_ids_json),
    allowedRoles: asStringArray(row.allowed_roles_json),
    reviewExpiresAt: row.review_expires_at ? new Date(row.review_expires_at) : null,
    clinicalApprovalRef: row.clinical_approval_ref,
    regulatoryApprovalRef: row.regulatory_approval_ref,
  };

  const decision = evaluateFeatureAccess({
    featureKey,
    env,
    organizationId: ctx?.organizationId ?? null,
    actorRole: ctx?.actorRole ?? null,
    globalLockdownActive: Boolean(row.global_lockdown_active),
    globalLockdownReason: row.global_lockdown_reason,
    policy,
  });
  assertFeatureDecisionAllowed(decision);
}
