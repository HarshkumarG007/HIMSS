import type { PlatformFeatureKey } from "@/lib/platform-security/catalog";

/**
 * Shared types and catalog for the strictly PLATFORM_OWNER-only Stakeholder Pitch Sandbox.
 *
 * SECURITY & REALITY FIRST BOUNDARIES:
 *  - ZERO database reads or writes (runs strictly on synthetic in-memory fixtures).
 *  - ZERO real patient records (PHI), ZERO outbound network calls, ZERO fake certifications.
 *  - Does NOT authorize Migration #53+ (eMAR) or any clinical release.
 */

export const SHOWCASE_MODULE_KEYS = [
  "emar",
  "lis",
  "pharmacy",
  "ed-triage",
  "ncd",
  "resource-exchange",
  "protocols",
  "integrations",
] as const;

export type ShowcaseModuleKey = (typeof SHOWCASE_MODULE_KEYS)[number];

export interface ShowcaseModuleMeta {
  key: ShowcaseModuleKey;
  gapId: string;
  featureKey: PlatformFeatureKey;
  title: string;
  subtitle: string;
  stageLabel: "INTERACTIVE_PITCH_SANDBOX" | "CONTRACT_SIMULATOR_DEMO_NOOP";
  candidateMigration: string;
  statusTag: string;
  pitchProblem: string;
  pitchSolution: string;
  measurableMetric: string;
  safeguardsAndRisks: string;
  investorUnlock: string;
  externalBlockers: readonly string[];
}

export const SHOWCASE_CATALOG: readonly ShowcaseModuleMeta[] = [
  {
    key: "emar",
    gapId: "GAP-01",
    featureKey: "digital_nursing_emar",
    title: "Closed-Loop Digital Nursing & eMAR",
    subtitle: "10-step bedside verification, Five Rights, high-alert dual-witness & SBAR handover",
    stageLabel: "INTERACTIVE_PITCH_SANDBOX",
    candidateMigration: "Migration #53+ (UNAUTHORIZED)",
    statusTag: "CH-18..CH-22 UNVALIDATED",
    pitchProblem: "Paper MAR sheets cause wrong-patient/dose errors, silent omissions, and dropped instructions across shift changes.",
    pitchSolution: "Mandatory 10-step state machine linking order check, 2-ID bedside match, allergy cross-check, Five Rights, mandatory exception reasons, and dual-nurse witness for high-alert drugs.",
    measurableMetric: "% eligible inpatient doses with 10-step traceability & dual-witness compliance (requires baseline pilot).",
    safeguardsAndRisks: "Strictly prohibits offline ADMINISTERED writes; blocks single-nurse high-alert sign-off and silent omissions.",
    investorUnlock: "Funding enables practicing nurse/doctor/pharmacist clinical review to sign off Migration #53+ spec.",
    externalBlockers: ["Clinician sign-off on EMAR_CANDIDATE_SPEC_PRE_M53.md", "Clinical hazard validation CH-18..CH-22", "Hospital nursing SOP calibration"],
  },
  {
    key: "lis",
    gapId: "GAP-02",
    featureKey: "lis_laboratory",
    title: "LIS Rejection, SLA Escalation & HL7 v2 Parser",
    subtitle: "Specimen recollection codes, critical-value countdown escalation & ORU^R01 parsing",
    stageLabel: "INTERACTIVE_PITCH_SANDBOX",
    candidateMigration: "Candidate #55 (NOT created)",
    statusTag: "NO LIVE ANALYZER BRIDGE",
    pitchProblem: "Hemolyzed tubes stall diagnosis silently and unacknowledged critical lab values sit unread in paper call logs.",
    pitchSolution: "Structured specimen rejection/recollection lifecycle, automatic SLA escalation ladder (duty doctor -> senior resident -> HoD), analyte trend deltas, and deterministic HL7 v2 ORU^R01 file-drop parser.",
    measurableMetric: "Median critical-result acknowledgement latency and recollection turnaround time.",
    safeguardsAndRisks: "Parser is read-only preview — never auto-posts clinical results without verified unit/reference range checks.",
    investorUnlock: "Funding covers NABL lab pilot, real analyzer ASTM/HL7 serial/TCP validation, and clinical escalation rules.",
    externalBlockers: ["NABL accreditation review", "Real analyzer HL7/ASTM validation", "Clinical reference-range sign-off"],
  },
  {
    key: "pharmacy",
    gapId: "GAP-03",
    featureKey: "pharmacy_supply_chain",
    title: "Inter-Facility Stock Transfer & Controlled-Drug Register",
    subtitle: "FEFO recall-locked batch transfers & Schedule H1/X dual-sign immutable ledger",
    stageLabel: "INTERACTIVE_PITCH_SANDBOX",
    candidateMigration: "Candidate #54 (NOT created)",
    statusTag: "D&C ACT SOP PENDING",
    pitchProblem: "Branches suffer simultaneous stockouts and expiry write-offs, while paper narcotic registers create audit gaps.",
    pitchSolution: "Atomic batch transfers preserving lot/expiry provenance with short-receipt variance alerts, plus append-only dual-witness Schedule H1/X balance tracking.",
    measurableMetric: "Stock-out days for top-100 essential drugs, expiry waste %, and controlled-drug variance = 0.",
    safeguardsAndRisks: "Blocks expired or recalled lot transfers and rejects single-pharmacist Schedule X dispensing.",
    investorUnlock: "Funding supports licensed pharmacist workflow audit and Drugs & Cosmetics Rules legal equivalence review.",
    externalBlockers: ["Licensed pharmacist SOP sign-off", "Drugs & Cosmetics Rules compliance check", "Physical barcode scanner pilot"],
  },
  {
    key: "ed-triage",
    gapId: "GAP-04",
    featureKey: "emergency_disaster_coord",
    title: "ED ESI-Inspired Triage & Mass-Casualty Surge Mode",
    subtitle: "Deterministic acuity queue + collision-free disaster IDs & surge bed allocation",
    stageLabel: "INTERACTIVE_PITCH_SANDBOX",
    candidateMigration: "Candidate #56 (NOT created)",
    statusTag: "NOT VALIDATED TRIAGE TOOL",
    pitchProblem: "Deteriorating arrivals wait behind minor walk-ins, and mass-casualty surges break identity tracking.",
    pitchSolution: "Configurable ESI-inspired acuity sorting with mandatory human clinician override, plus surge mode allocating temporary disaster IDs queued for deferred non-destructive merge.",
    measurableMetric: "Door-to-triage minutes, high-acuity door-to-doctor time, and post-event ID reconciliation rate.",
    safeguardsAndRisks: "Never replaces licensed triage nurses or India 108/112 emergency services; flags atypical-presentation caution.",
    investorUnlock: "Funding enables ED physician/nurse validation, paper-fallback drills, and 108/112 coordination MOUs.",
    externalBlockers: ["ED clinician validation", "108/112 coordination protocol MOU", "Mass-casualty drill testing"],
  },
  {
    key: "ncd",
    gapId: "GAP-05",
    featureKey: "population_health_ncd",
    title: "Diabetes & Hypertension NCD Registries",
    subtitle: "Opt-in de-identified HbA1c/BP cohort stratification & missed-visit recall queue",
    stageLabel: "INTERACTIVE_PITCH_SANDBOX",
    candidateMigration: "Candidate #57 (NOT created)",
    statusTag: "IDSP / CLINICAL REVIEW PENDING",
    pitchProblem: "Chronic-care patients fall through the cracks between OPD visits, driving preventable hospitalizations.",
    pitchSolution: "Consent-bound registries stratifying HbA1c/BP risk buckets and generating overdue recall batches routed through DEMO_NOOP messaging.",
    measurableMetric: "90-day chronic-care return rate and missed-appointment recovery rate.",
    safeguardsAndRisks: "Strict opt-in consent filtering; zero automatic SMS/WhatsApp dispatch without TRAI-DLT.",
    investorUnlock: "Funding unlocks TRAI-DLT messaging, public-health reporting alignment, and clinical threshold sign-off.",
    externalBlockers: ["TRAI-DLT SMS / WhatsApp approval", "IDSP / state NCD reporting format check", "Clinical threshold approval"],
  },
  {
    key: "resource-exchange",
    gapId: "GAP-06",
    featureKey: "hospital_resource_exchange",
    title: "Zero-PHI Hospital-to-Hospital Resource Exchange",
    subtitle: "Aggregate ICU/ventilator/blood-group directory with TTL staleness guard",
    stageLabel: "INTERACTIVE_PITCH_SANDBOX",
    candidateMigration: "Candidate #58 (NOT created)",
    statusTag: "PARTNER MOUS PENDING",
    pitchProblem: "Ambulances and families lose the golden hour calling hospitals one by one for ICU beds or rare blood groups.",
    pitchSolution: "Signed bilateral opt-in feed sharing strictly zero-PHI aggregate counts with automatic TTL staleness flags and mandatory phone confirmation before departure.",
    measurableMetric: "Mean referral acceptance time & zero PHI exposure across exchange endpoints.",
    safeguardsAndRisks: "Rejects stale feeds (>TTL) from appearing live; refuses any field containing patient identifiers.",
    investorUnlock: "Funding enables multi-hospital pilot onboarding, legal partner MOUs, and regional availability SLA.",
    externalBlockers: ["Multi-hospital partner MOUs", "Regional governance agreement", "VAPT on cross-org feed"],
  },
  {
    key: "protocols",
    gapId: "GAP-07",
    featureKey: "clinical_knowledge_engine",
    title: "Institutional Clinical Protocol & Evidence Library",
    subtitle: "Immutable versioned SOPs with named owner & hard review-expiry banners",
    stageLabel: "INTERACTIVE_PITCH_SANDBOX",
    candidateMigration: "Candidate #59 (NOT created)",
    statusTag: "LICENSED CONTENT PENDING",
    pitchProblem: "Staff hunt through scattered PDFs and stale WhatsApp files for local antibiotic, sepsis, or discharge SOPs.",
    pitchSolution: "Versioned immutable protocol lifecycle (DRAFT -> CLINICIAN_APPROVED -> SUPERSEDED) with owner attribution, specialty search, and hard expiry warnings.",
    measurableMetric: "% of active institutional protocols within review date and median SOP lookup time.",
    safeguardsAndRisks: "Zero auto-applied clinical orders; expired protocols display prominent non-dismissible warning.",
    investorUnlock: "Funding covers licensed medical-content subscriptions and hospital clinical committee governance.",
    externalBlockers: ["Licensed clinical guideline rights", "Hospital medical director approval", "CDSCO MDSW counsel review"],
  },
  {
    key: "integrations",
    gapId: "GAP-08",
    featureKey: "abdm_fhir_interoperability",
    title: "External Integration Contract Simulators (DEMO_NOOP)",
    subtitle: "ABDM M1-M3, HMAC Payment Webhook, TRAI-DLT/WhatsApp, DPDP Grievance & Caregiver Proxy",
    stageLabel: "CONTRACT_SIMULATOR_DEMO_NOOP",
    candidateMigration: "No migration (Adapter Contracts)",
    statusTag: "EXTERNAL CERTS & VENDORS REQUIRED",
    pitchProblem: "Stakeholders need proof that HospitalOS is integration-ready without paying upfront or faking live certifications.",
    pitchSolution: "Executable contract harnesses verifying real HMAC-SHA256 webhook signatures, idempotency replay dedup, ABDM consent state flows, TRAI-DLT receipt states, TURN/SFU config validation, DPDP grievance SLA, and time-boxed MH-excluded caregiver proxy.",
    measurableMetric: "Contract verification pass rate & zero unverified live external dispatches.",
    safeguardsAndRisks: "Strictly DEMO_NOOP — zero outbound calls, zero payment capture, zero SMS sent, zero fake certification claims.",
    investorUnlock: "Funding unlocks NHA ABDM sandbox/prod cert, Razorpay/UPI KYC, TRAI-DLT/WhatsApp, TURN/SFU & India ap-south-1 hosting.",
    externalBlockers: ["NHA ABDM & PM-JAY certification", "Payment gateway KYC & GST/CA review", "TRAI-DLT SMS & Meta WhatsApp Business", "Paid TURN/SFU & RMP verification", "DPDP counsel & India ap-south-1 Postgres"],
  },
];

export const SHOWCASE_META_MAP: ReadonlyMap<ShowcaseModuleKey, ShowcaseModuleMeta> = new Map(
  SHOWCASE_CATALOG.map((item) => [item.key, item])
);

export function isShowcaseModuleKey(value: string): value is ShowcaseModuleKey {
  return SHOWCASE_META_MAP.has(value as ShowcaseModuleKey);
}
