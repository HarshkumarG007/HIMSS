import {
  APP_BRAND_NAME,
  APP_VERSION,
  NON_AFFILIATION_NOTICE,
} from "./reality/demo-enforcement";

/**
 * Curated OpenAPI 3.1 summary specification (zero external runtime dependency).
 * Authenticated access only — never exposes secret values or real hospital URLs.
 */
export function buildOpenApiSpec() {
  return {
    openapi: "3.1.0",
    info: {
      title: `${APP_BRAND_NAME} REST API (Prototype Summary)`,
      version: APP_VERSION,
      description: `Unvalidated synthetic-data demonstration API. ${NON_AFFILIATION_NOTICE}`,
    },
    servers: [{ url: "/", description: "Active deployment origin" }],
    paths: {
      "/api/health": { get: { summary: "Service & database health probe" } },
      "/api/metrics": { get: { summary: "Prometheus operational telemetry (audit:read)" } },
      "/api/openapi": { get: { summary: "OpenAPI 3.1 summary specification (authenticated)" } },
      "/api/codes/search": { get: { summary: "Starter ICD/LOINC/INN lookup (authenticated)" } },
      "/api/clinical/icu-flowsheets": { get: { summary: "List ICU flowsheets" }, post: { summary: "Record append-only ICU flowsheet entry (clinical:icu_write)" } },
      "/api/clinical/immunizations": { get: { summary: "List immunization records" }, post: { summary: "Record append-only immunization (clinical:icu_write)" } },
      "/api/clinical/surveillance": { get: { summary: "List IDSP notifiable disease cases" }, post: { summary: "Create surveillance draft (surveillance:manage)" } },
      "/api/field-drafts": { get: { summary: "List scoped field draft submissions" }, post: { summary: "Idempotent sync with conflict detection (field_drafts:write)" } },
      "/api/field-drafts/{id}/resolve": { post: { summary: "Explicit human conflict resolution (field_drafts:write)" } },
      "/api/privacy/requests": { get: { summary: "List DPDP data-principal requests (dpdp:requests_manage)" }, post: { summary: "Create DPDP request record (dpdp:requests_manage)" } },
      "/api/privacy/requests/{id}/transition": { post: { summary: "Update DPDP request with mandatory retention-law guard (dpdp:requests_manage)" } },
      "/api/hic/mental-health/break-glass": { get: { summary: "List dual-approval break-glass requests (hic:mh_grant_manage)" }, post: { summary: "Request dual-approval emergency MH access" } },
      "/api/hic/mental-health/break-glass/{id}/decide": { post: { summary: "Approve/reject break-glass (requester <> approver enforced in PG)" } },
      "/api/interoperability/outbox": { get: { summary: "List interoperability outbox events (outbox:manage)" }, post: { summary: "Enqueue DEMO_NOOP outbox event (outbox:manage)" } },
      "/api/interoperability/fhir/patient/{id}": { get: { summary: "Read-only FHIR R4 document Bundle (incl. Condition, Immunization, non-MH CarePlan) tagged DEMO/HTEST" } },
      "/api/interoperability/abdm-consents": { get: { summary: "List local ABDM consent records (abdm:consent_manage)" }, post: { summary: "Record local consent with mentalHealthExcluded=true" } },
      "/api/interoperability/abdm-consents/{id}/revoke": { post: { summary: "Revoke local ABDM consent record" } },
      "/api/ai/soap-draft": { post: { summary: "De-identified local SOAP draft generator (ai:clinical_assist)" } },
      "/api/ai/code-assist": { post: { summary: "Starter ICD/LOINC/INN code ranker (ai:clinical_assist)" } },
      "/api/ai/handout": { post: { summary: "Multilingual draft patient handout builder (ai:clinical_assist)" } },
      "/api/ai/early-warning": { post: { summary: "NEWS2-inspired screening calculator (ai:clinical_assist)" } },
      "/api/ai/safety-brief": { post: { summary: "Evidence-cited patient safety brief incl. starter DDI (excludes MH notes)" } },
      "/api/ai/ops-forecast": { get: { summary: "Zero-PHI EWMA queue/stockout/lab-TAT forecast (ai:ops_assist)" } },
      "/api/ai/ops-query": { post: { summary: "Allow-listed NL ops intent router — zero SQL generation (ai:ops_assist)" } },
      "/api/ai/drafts": { get: { summary: "List role-filtered AI draft review records (authenticated)" } },
      "/api/ai/drafts/{id}/review": { post: { summary: "Record human-in-the-loop review decision (>=5-char note)" } },
      "/api/patients/{id}/journey": { get: { summary: "Unified chronological patient journey timeline (excludes MH notes)" } },
      "/api/follow-ups": { get: { summary: "List follow-up reminders (followups:manage)" }, post: { summary: "Schedule follow-up reminder" } },
      "/api/follow-ups/{id}/transition": { post: { summary: "Update follow-up status (REMINDED_DEMO_NOOP when external dispatch blocked)" } },
      "/api/clinical/alerts": { get: { summary: "List persistent ClinicalAlert queue (clinical:alerts_manage)" }, post: { summary: "Create traceable ClinicalAlert" } },
      "/api/clinical/alerts/{id}/acknowledge": { post: { summary: "Acknowledge or dismiss ClinicalAlert (>=5-char note enforced in PG)" } },
      "/api/clinical/alerts/{id}/escalate": { post: { summary: "Escalate ClinicalAlert to senior reviewer" } },
      "/api/patients/{id}/med-reconciliation": { get: { summary: "List patient medication reconciliations" }, post: { summary: "Create/sign medication reconciliation" } },
      "/api/continuity/outcomes": { get: { summary: "List post-discharge PRO check-ins (continuity:manage)" }, post: { summary: "Record PRO check-in with automatic red-flag ClinicalAlert creation" } },
      "/api/continuity/scorecard": { get: { summary: "Patient Never Gets Lost continuity scorecard (excludes MH notes)" } },
      "/api/billing/estimate": { get: { summary: "List versioned treatment cost estimates" }, post: { summary: "Create integer-paise treatment cost estimate" } },
      "/api/affordability/scheme-screen": { post: { summary: "Informational scheme pre-screen (always EXTERNAL_VERIFICATION_REQUIRED)" } },
      "/api/billing/assistance": { get: { summary: "List assistance applications" }, post: { summary: "Create assistance application (separate requested/approved/disbursed)" } },
      "/api/billing/assistance/{id}/transition": { post: { summary: "Optimistic-CAS status/disbursement transition (enforces disbursed <= approved <= requested)" } },
      "/api/pharmacy/affordability": { get: { summary: "Generic-ingredient stock & MRP provenance finder (never auto-substitutes)" } },
      "/api/ops/emergency-transfers": { get: { summary: "List emergency pre-arrival transfers (emergency:transfer_manage)" }, post: { summary: "Create idempotent pre-arrival handoff (around 108/112)" } },
      "/api/ops/emergency-transfers/{id}/status": { post: { summary: "Optimistic-CAS transfer transition & receiving-facility acknowledgement" } },
      "/api/operations/action-board": { get: { summary: "Zero-PHI Proactive Action Board with source, uncertainty & human owner (reports:read)" } },
      "/api/audit-logs/export": { get: { summary: "Ed25519-verifiable audit log export with legal-notice header (audit:read)" } },
    },
  };
}
