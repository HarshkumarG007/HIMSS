export type CapabilityStatus =
  | "implemented"
  | "partially_implemented"
  | "simulated"
  | "stubbed"
  | "not_implemented"
  | "not_verified"
  | "not_assessed";

export type ProductionApprovalStatus = "not_approved" | "under_review" | "approved";

export type WarningLevel =
  | "L1_INFO"
  | "L2_CAUTION"
  | "L3_SAFETY_CRITICAL"
  | "L4_PROHIBITED_RELIANCE";

export interface CapabilityDisclosure {
  id: string;
  name: string;
  domain: string;
  status: CapabilityStatus;
  secondaryStatuses?: CapabilityStatus[];
  actualBehavior: string;
  limitations: string[];
  potentialConsequences: string[];
  safeguards: string[];
  evidence: string[];
  explicitlyNotClaimed: string[];
  externalDependencies: string[];
  independentValidation: boolean;
  lastVerified: string;
  productionApproval: ProductionApprovalStatus;
}

export interface ContextualWarningSpec {
  id: string;
  surface: string;
  matchPrefixes: string[];
  level: WarningLevel;
  title: string;
  shortBanner: string;
  intendedUse: string;
  actualBehavior: string;
  doesNotDo: string;
  consequences: string;
  doInstead: string;
  documentStamp?: string;
}

export interface KnownLimitationRecord {
  id: string;
  title: string;
  modules: string[];
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  description: string;
  consequence: string;
  mitigation: string;
  status: "OPEN" | "MITIGATED_DEMO_ONLY" | "EXTERNAL_GATE";
  lastReviewed: string;
}

export interface LegalFrameworkRecord {
  id: string;
  name: string;
  jurisdiction: string;
  sourceVerification: string;
  applicability: string;
  provisions: string;
  currentStatus: string;
  evidence: string[];
  openQuestions: string[];
  reviewStatus: "UNREVIEWED_DRAFT_REQUIRES_COUNSEL";
  lastReviewed: string;
}

export interface ReleaseBlockerRecord {
  id: string;
  category: string;
  requirement: string;
  status: "BLOCKED" | "PENDING_EXTERNAL" | "PENDING_COUNSEL" | "PENDING_ENGINEERING";
  owner: string;
}

export interface DisclosureChangelogEntry {
  version: string;
  date: string;
  summary: string;
  ref: string;
}

export const CAPABILITY_STATUS_LABELS: Record<CapabilityStatus, string> = {
  implemented: "Implemented",
  partially_implemented: "Partially Implemented",
  simulated: "Simulated",
  stubbed: "Stubbed",
  not_implemented: "Not Implemented",
  not_verified: "Not Independently Verified",
  not_assessed: "Not Assessed",
};

export const WARNING_LEVEL_LABELS: Record<WarningLevel, string> = {
  L1_INFO: "Level 1 — Informational",
  L2_CAUTION: "Level 2 — Operational Caution",
  L3_SAFETY_CRITICAL: "Level 3 — Safety-Critical Warning",
  L4_PROHIBITED_RELIANCE: "Level 4 — Prohibited Real-World Reliance",
};
