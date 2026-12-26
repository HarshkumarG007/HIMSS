/**
 * Authoritative Governance Catalog for ALL 17 HospitalOS 3.0 Innovation Areas
 * (12 Innovation Pillars + 5 Breakthrough Capabilities).
 *
 * All areas start STRICTLY DENY-BY-DEFAULT in demo, pilot, and production.
 * Automated CI passage NEVER satisfies clinical or regulatory approval gates.
 */

export const PLATFORM_FEATURE_KEYS = [
  "clinical_safety_engine",
  "digital_nursing_emar",
  "pharmacy_supply_chain",
  "lis_laboratory",
  "ai_documentation_copilot",
  "abdm_fhir_interoperability",
  "smart_hospital_ops",
  "telemedicine_rpm",
  "revenue_insurance_pmjay",
  "patient_family_companion",
  "emergency_disaster_coord",
  "population_health_ncd",
  "universal_health_timeline",
  "hospital_resource_exchange",
  "ai_ops_agent",
  "clinical_knowledge_engine",
  "low_connectivity_india",
] as const;

export type PlatformFeatureKey = (typeof PLATFORM_FEATURE_KEYS)[number];

export interface PlatformFeatureDefinition {
  featureKey: PlatformFeatureKey;
  code: string;
  title: string;
  domain: string;
  riskTier: "CRITICAL" | "HIGH" | "MEDIUM";
  clinicalValidationRequired: boolean;
  regulatoryGateRequired: boolean;
  requiredGates: readonly string[];
}

export const PLATFORM_FEATURE_CATALOG: readonly PlatformFeatureDefinition[] = [
  { featureKey: "clinical_safety_engine", code: "INNOV-01", title: "Clinical Safety Engine & Alerts", domain: "Pillar 01", riskTier: "CRITICAL", clinicalValidationRequired: true, regulatoryGateRequired: true, requiredGates: ["RB-01", "RB-03"] },
  { featureKey: "digital_nursing_emar", code: "INNOV-02", title: "Digital Nursing & Closed-Loop eMAR", domain: "Pillar 02", riskTier: "CRITICAL", clinicalValidationRequired: true, regulatoryGateRequired: true, requiredGates: ["RB-01", "M3-EMAR-SPEC"] },
  { featureKey: "pharmacy_supply_chain", code: "INNOV-03", title: "Pharmacy & Medication Supply Chain", domain: "Pillar 03", riskTier: "CRITICAL", clinicalValidationRequired: true, regulatoryGateRequired: true, requiredGates: ["RB-01", "RB-04"] },
  { featureKey: "lis_laboratory", code: "INNOV-04", title: "Full Laboratory Information System (LIS)", domain: "Pillar 04", riskTier: "HIGH", clinicalValidationRequired: true, regulatoryGateRequired: true, requiredGates: ["RB-01", "RB-07"] },
  { featureKey: "ai_documentation_copilot", code: "INNOV-05", title: "AI Medical Documentation Copilot", domain: "Pillar 05", riskTier: "CRITICAL", clinicalValidationRequired: true, regulatoryGateRequired: true, requiredGates: ["RB-01", "RB-03"] },
  { featureKey: "abdm_fhir_interoperability", code: "INNOV-06", title: "ABDM & FHIR R4 Interoperability", domain: "Pillar 06", riskTier: "HIGH", clinicalValidationRequired: false, regulatoryGateRequired: true, requiredGates: ["RB-04", "RB-07"] },
  { featureKey: "smart_hospital_ops", code: "INNOV-07", title: "Smart Hospital Operations & Forecasting", domain: "Pillar 07", riskTier: "MEDIUM", clinicalValidationRequired: false, regulatoryGateRequired: false, requiredGates: ["RB-06"] },
  { featureKey: "telemedicine_rpm", code: "INNOV-08", title: "Telemedicine & Remote Patient Monitoring", domain: "Pillar 08", riskTier: "HIGH", clinicalValidationRequired: true, regulatoryGateRequired: true, requiredGates: ["RB-01", "RB-04", "RB-07"] },
  { featureKey: "revenue_insurance_pmjay", code: "INNOV-09", title: "Revenue, Insurance & PM-JAY Intelligence", domain: "Pillar 09", riskTier: "HIGH", clinicalValidationRequired: false, regulatoryGateRequired: true, requiredGates: ["RB-04", "RB-07"] },
  { featureKey: "patient_family_companion", code: "INNOV-10", title: "Patient & Family Digital Companion", domain: "Pillar 10", riskTier: "HIGH", clinicalValidationRequired: false, regulatoryGateRequired: true, requiredGates: ["RB-04", "RB-05"] },
  { featureKey: "emergency_disaster_coord", code: "INNOV-11", title: "Emergency Triage & Disaster Coordination", domain: "Pillar 11", riskTier: "CRITICAL", clinicalValidationRequired: true, regulatoryGateRequired: true, requiredGates: ["RB-01", "RB-04", "RB-07"] },
  { featureKey: "population_health_ncd", code: "INNOV-12", title: "Population Health & NCD Registries", domain: "Pillar 12", riskTier: "HIGH", clinicalValidationRequired: true, regulatoryGateRequired: true, requiredGates: ["RB-01", "RB-04"] },
  { featureKey: "universal_health_timeline", code: "BRK-A", title: "Universal Patient Health Timeline", domain: "Breakthrough A", riskTier: "HIGH", clinicalValidationRequired: true, regulatoryGateRequired: true, requiredGates: ["RB-01", "RB-04", "RB-07"] },
  { featureKey: "hospital_resource_exchange", code: "BRK-B", title: "Hospital-to-Hospital Resource Exchange", domain: "Breakthrough B", riskTier: "HIGH", clinicalValidationRequired: false, regulatoryGateRequired: true, requiredGates: ["RB-02", "RB-04"] },
  { featureKey: "ai_ops_agent", code: "BRK-C", title: "AI Hospital Operations Agent", domain: "Breakthrough C", riskTier: "HIGH", clinicalValidationRequired: false, regulatoryGateRequired: true, requiredGates: ["RB-02", "RB-03"] },
  { featureKey: "clinical_knowledge_engine", code: "BRK-D", title: "Clinical Knowledge & Evidence Engine", domain: "Breakthrough D", riskTier: "CRITICAL", clinicalValidationRequired: true, regulatoryGateRequired: true, requiredGates: ["RB-01", "RB-03"] },
  { featureKey: "low_connectivity_india", code: "BRK-E", title: "Low-Connectivity India Offline Access", domain: "Breakthrough E", riskTier: "MEDIUM", clinicalValidationRequired: false, regulatoryGateRequired: true, requiredGates: ["RB-02", "RB-09"] },
];

export const PLATFORM_FEATURE_SET: ReadonlySet<string> = new Set(PLATFORM_FEATURE_KEYS);

export function isPlatformFeatureKey(key: string): key is PlatformFeatureKey {
  return PLATFORM_FEATURE_SET.has(key);
}
