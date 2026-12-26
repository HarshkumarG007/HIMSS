import {
  APP_BRAND_NAME,
  APP_VERSION,
  NON_AFFILIATION_NOTICE,
  PLACEHOLDER_CONTACT_EMAIL,
} from "./reality/demo-enforcement";

interface OpenApiRouteEntry {
  path: string;
  tag: string;
  params?: readonly string[];
  ops: readonly {
    method: "get" | "post" | "put" | "patch" | "delete";
    summary: string;
    auth: "session" | "platform" | "kiosk" | "cron" | "public";
  }[];
}

/**
 * Exhaustive OpenAPI 3.1 route catalog covering all 197 non-catchall API routes
 * (269 HTTP operations). Guarded by tests/unit/openapi-spec.test.ts so it
 * cannot silently drift from src/app/api route handlers.
 * Zero runtime filesystem access — safe for Vercel serverless and Docker.
 */
const ROUTE_CATALOG: readonly OpenApiRouteEntry[] = [
  { path: "/api/admissions", tag: "IPD & Admissions", ops: [{ method: "get", summary: "Read admissions (admissions:read)", auth: "session" }, { method: "post", summary: "Create / execute admissions (admissions:write)", auth: "session" }] },
  { path: "/api/admissions/{id}", tag: "IPD & Admissions", params: ["id"], ops: [{ method: "get", summary: "Read admissions by id (admissions:read)", auth: "session" }] },
  { path: "/api/affordability/scheme-screen", tag: "Affordability", ops: [{ method: "post", summary: "Create / execute affordability scheme screen (affordability:manage)", auth: "session" }] },
  { path: "/api/ai/code-assist", tag: "Local AI Studio", ops: [{ method: "post", summary: "Create / execute ai code assist (ai:clinical_assist)", auth: "session" }] },
  { path: "/api/ai/drafts", tag: "Local AI Studio", ops: [{ method: "get", summary: "Read ai drafts (authenticated)", auth: "session" }] },
  { path: "/api/ai/drafts/{id}/review", tag: "Local AI Studio", params: ["id"], ops: [{ method: "post", summary: "Create / execute ai drafts by id review (ai:clinical_assist)", auth: "session" }] },
  { path: "/api/ai/early-warning", tag: "Local AI Studio", ops: [{ method: "post", summary: "Create / execute ai early warning (ai:clinical_assist)", auth: "session" }] },
  { path: "/api/ai/handout", tag: "Local AI Studio", ops: [{ method: "post", summary: "Create / execute ai handout (ai:clinical_assist)", auth: "session" }] },
  { path: "/api/ai/ops-forecast", tag: "Local AI Studio", ops: [{ method: "get", summary: "Read ai ops forecast (ai:ops_assist)", auth: "session" }] },
  { path: "/api/ai/ops-query", tag: "Local AI Studio", ops: [{ method: "post", summary: "Create / execute ai ops query (ai:ops_assist)", auth: "session" }] },
  { path: "/api/ai/safety-brief", tag: "Local AI Studio", ops: [{ method: "post", summary: "Create / execute ai safety brief (ai:clinical_assist)", auth: "session" }] },
  { path: "/api/ai/soap-draft", tag: "Local AI Studio", ops: [{ method: "post", summary: "Create / execute ai soap draft (ai:clinical_assist)", auth: "session" }] },
  { path: "/api/appointments", tag: "OPD & Scheduling", ops: [{ method: "get", summary: "Read appointments (appointments:read)", auth: "session" }, { method: "post", summary: "Create / execute appointments (appointments:write)", auth: "session" }] },
  { path: "/api/appointments/{id}", tag: "OPD & Scheduling", params: ["id"], ops: [{ method: "get", summary: "Read appointments by id (appointments:read)", auth: "session" }] },
  { path: "/api/appointments/{id}/status", tag: "OPD & Scheduling", params: ["id"], ops: [{ method: "patch", summary: "Update appointments by id status (appointments:status_own)", auth: "session" }] },
  { path: "/api/audit-logs", tag: "Audit & Security", ops: [{ method: "get", summary: "Read audit logs (audit:read)", auth: "session" }] },
  { path: "/api/audit-logs/export", tag: "Audit & Security", ops: [{ method: "get", summary: "Read audit logs export (audit:read)", auth: "session" }] },
  { path: "/api/auth/facilities", tag: "Auth & MFA", ops: [{ method: "get", summary: "Read auth facilities (authenticated)", auth: "session" }] },
  { path: "/api/auth/login", tag: "Auth & MFA", ops: [{ method: "post", summary: "Create / execute auth login", auth: "public" }] },
  { path: "/api/auth/logout", tag: "Auth & MFA", ops: [{ method: "post", summary: "Create / execute auth logout", auth: "public" }] },
  { path: "/api/auth/me", tag: "Auth & MFA", ops: [{ method: "get", summary: "Read auth me (authenticated)", auth: "session" }] },
  { path: "/api/auth/mfa/challenge", tag: "Auth & MFA", ops: [{ method: "post", summary: "Create / execute auth mfa challenge", auth: "public" }] },
  { path: "/api/auth/mfa/disable", tag: "Auth & MFA", ops: [{ method: "post", summary: "Create / execute auth mfa disable (authenticated)", auth: "session" }] },
  { path: "/api/auth/mfa/enroll", tag: "Auth & MFA", ops: [{ method: "post", summary: "Create / execute auth mfa enroll (authenticated)", auth: "session" }] },
  { path: "/api/auth/mfa/status", tag: "Auth & MFA", ops: [{ method: "get", summary: "Read auth mfa status (authenticated)", auth: "session" }] },
  { path: "/api/auth/mfa/verify-enrollment", tag: "Auth & MFA", ops: [{ method: "post", summary: "Create / execute auth mfa verify enrollment (authenticated)", auth: "session" }] },
  { path: "/api/auth/password-reset/confirm", tag: "Auth & MFA", ops: [{ method: "post", summary: "Create / execute auth password reset confirm", auth: "public" }] },
  { path: "/api/auth/password-reset/request", tag: "Auth & MFA", ops: [{ method: "post", summary: "Create / execute auth password reset request", auth: "public" }] },
  { path: "/api/auth/switch-facility", tag: "Auth & MFA", ops: [{ method: "post", summary: "Create / execute auth switch facility (authenticated)", auth: "session" }] },
  { path: "/api/beds", tag: "IPD & Admissions", ops: [{ method: "post", summary: "Create / execute beds (wards:manage)", auth: "session" }] },
  { path: "/api/beds/{id}", tag: "IPD & Admissions", params: ["id"], ops: [{ method: "patch", summary: "Update beds by id (beds:status_manage)", auth: "session" }] },
  { path: "/api/billing/assistance", tag: "Billing & Revenue", ops: [{ method: "get", summary: "Read billing assistance (affordability:manage)", auth: "session" }, { method: "post", summary: "Create / execute billing assistance (affordability:manage)", auth: "session" }] },
  { path: "/api/billing/assistance/{id}/transition", tag: "Billing & Revenue", params: ["id"], ops: [{ method: "post", summary: "Create / execute billing assistance by id transition (affordability:manage)", auth: "session" }] },
  { path: "/api/billing/cash-shifts", tag: "Billing & Revenue", ops: [{ method: "get", summary: "Read billing cash shifts (billing:read)", auth: "session" }, { method: "post", summary: "Create / execute billing cash shifts (payments:record)", auth: "session" }] },
  { path: "/api/billing/cash-shifts/{id}/close", tag: "Billing & Revenue", params: ["id"], ops: [{ method: "post", summary: "Create / execute billing cash shifts by id close (payments:record)", auth: "session" }] },
  { path: "/api/billing/claims", tag: "Billing & Revenue", ops: [{ method: "get", summary: "Read billing claims (billing:read)", auth: "session" }, { method: "post", summary: "Create / execute billing claims (billing:write)", auth: "session" }] },
  { path: "/api/billing/claims/{id}/transition", tag: "Billing & Revenue", params: ["id"], ops: [{ method: "post", summary: "Create / execute billing claims by id transition (billing:write)", auth: "session" }] },
  { path: "/api/billing/estimate", tag: "Billing & Revenue", ops: [{ method: "get", summary: "Read billing estimate (affordability:manage)", auth: "session" }, { method: "post", summary: "Create / execute billing estimate (affordability:manage)", auth: "session" }] },
  { path: "/api/billing/tariffs", tag: "Billing & Revenue", ops: [{ method: "get", summary: "Read billing tariffs (billing:read)", auth: "session" }, { method: "post", summary: "Create / execute billing tariffs (billing:write)", auth: "session" }] },
  { path: "/api/bills", tag: "Billing & Revenue", ops: [{ method: "get", summary: "Read bills (billing:read)", auth: "session" }, { method: "post", summary: "Create / execute bills (billing:write)", auth: "session" }] },
  { path: "/api/bills/{id}", tag: "Billing & Revenue", params: ["id"], ops: [{ method: "get", summary: "Read bills by id (billing:read)", auth: "session" }, { method: "patch", summary: "Update bills by id (billing:write)", auth: "session" }] },
  { path: "/api/bills/{id}/items", tag: "Billing & Revenue", params: ["id"], ops: [{ method: "post", summary: "Create / execute bills by id items (billing:write)", auth: "session" }] },
  { path: "/api/bills/{id}/items/{itemId}", tag: "Billing & Revenue", params: ["id","itemId"], ops: [{ method: "patch", summary: "Update bills by id items by itemId (billing:write)", auth: "session" }, { method: "delete", summary: "Delete / revoke bills by id items by itemId (billing:write)", auth: "session" }] },
  { path: "/api/bills/{id}/payments", tag: "Billing & Revenue", params: ["id"], ops: [{ method: "post", summary: "Create / execute bills by id payments (payments:record)", auth: "session" }] },
  { path: "/api/bills/{id}/refunds", tag: "Billing & Revenue", params: ["id"], ops: [{ method: "post", summary: "Create / execute bills by id refunds (payments:refund)", auth: "session" }] },
  { path: "/api/clinical-safety/incidents", tag: "Clinical Safety", ops: [{ method: "get", summary: "Read clinical safety incidents (incidents:read)", auth: "session" }, { method: "post", summary: "Create / execute clinical safety incidents (incidents:report)", auth: "session" }] },
  { path: "/api/clinical/alerts", tag: "Clinical & EHR", ops: [{ method: "get", summary: "Read clinical alerts (clinical:alerts_manage)", auth: "session" }, { method: "post", summary: "Create / execute clinical alerts (clinical:alerts_manage)", auth: "session" }] },
  { path: "/api/clinical/alerts/{id}/acknowledge", tag: "Clinical & EHR", params: ["id"], ops: [{ method: "post", summary: "Create / execute clinical alerts by id acknowledge (clinical:alerts_manage)", auth: "session" }] },
  { path: "/api/clinical/alerts/{id}/escalate", tag: "Clinical & EHR", params: ["id"], ops: [{ method: "post", summary: "Create / execute clinical alerts by id escalate (clinical:alerts_manage)", auth: "session" }] },
  { path: "/api/clinical/icu-flowsheets", tag: "Clinical & EHR", ops: [{ method: "get", summary: "Read clinical icu flowsheets (admissions:read)", auth: "session" }, { method: "post", summary: "Create / execute clinical icu flowsheets (clinical:icu_write)", auth: "session" }] },
  { path: "/api/clinical/immunizations", tag: "Clinical & EHR", ops: [{ method: "get", summary: "Read clinical immunizations (patients:read)", auth: "session" }, { method: "post", summary: "Create / execute clinical immunizations (clinical:icu_write)", auth: "session" }] },
  { path: "/api/clinical/surveillance", tag: "Clinical & EHR", ops: [{ method: "get", summary: "Read clinical surveillance (surveillance:manage)", auth: "session" }, { method: "post", summary: "Create / execute clinical surveillance (surveillance:manage)", auth: "session" }] },
  { path: "/api/codes/search", tag: "Terminology", ops: [{ method: "get", summary: "Read codes search (authenticated)", auth: "session" }] },
  { path: "/api/consultations", tag: "Clinical & EHR", ops: [{ method: "get", summary: "Read consultations (consultations:read)", auth: "session" }, { method: "post", summary: "Create / execute consultations (consultations:write)", auth: "session" }] },
  { path: "/api/consultations/{id}/amendments", tag: "Clinical & EHR", params: ["id"], ops: [{ method: "post", summary: "Create / execute consultations by id amendments (consultations:amend)", auth: "session" }] },
  { path: "/api/continuity/outcomes", tag: "Continuity & Safety", ops: [{ method: "get", summary: "Read continuity outcomes (continuity:manage)", auth: "session" }, { method: "post", summary: "Create / execute continuity outcomes (continuity:manage)", auth: "session" }] },
  { path: "/api/continuity/scorecard", tag: "Continuity & Safety", ops: [{ method: "get", summary: "Read continuity scorecard (continuity:manage)", auth: "session" }] },
  { path: "/api/cron/waitlist-expire", tag: "Operations & Cron", ops: [{ method: "get", summary: "Read cron waitlist expire", auth: "cron" }, { method: "post", summary: "Create / execute cron waitlist expire", auth: "cron" }] },
  { path: "/api/dashboard", tag: "Operations", ops: [{ method: "get", summary: "Read dashboard (dashboard:read)", auth: "session" }] },
  { path: "/api/discharges", tag: "IPD & Admissions", ops: [{ method: "get", summary: "Read discharges (discharge:process)", auth: "session" }, { method: "post", summary: "Create / execute discharges (discharge:process)", auth: "session" }] },
  { path: "/api/doctors", tag: "Masters", ops: [{ method: "get", summary: "Read doctors (doctors:read)", auth: "session" }, { method: "post", summary: "Create / execute doctors (doctors:manage)", auth: "session" }] },
  { path: "/api/doctors/{id}", tag: "Masters", params: ["id"], ops: [{ method: "patch", summary: "Update doctors by id (doctors:manage)", auth: "session" }] },
  { path: "/api/field-drafts", tag: "Offline Field Drafts", ops: [{ method: "get", summary: "Read field drafts (field_drafts:write)", auth: "session" }, { method: "post", summary: "Create / execute field drafts (field_drafts:write)", auth: "session" }] },
  { path: "/api/field-drafts/{id}/resolve", tag: "Offline Field Drafts", params: ["id"], ops: [{ method: "post", summary: "Create / execute field drafts by id resolve (field_drafts:write)", auth: "session" }] },
  { path: "/api/follow-ups", tag: "Continuity & Safety", ops: [{ method: "get", summary: "Read follow ups (followups:manage)", auth: "session" }, { method: "post", summary: "Create / execute follow ups (followups:manage)", auth: "session" }] },
  { path: "/api/follow-ups/{id}/transition", tag: "Continuity & Safety", params: ["id"], ops: [{ method: "post", summary: "Create / execute follow ups by id transition (followups:manage)", auth: "session" }] },
  { path: "/api/health", tag: "System", ops: [{ method: "get", summary: "Read health", auth: "public" }] },
  { path: "/api/health-records/share", tag: "Connected Care", ops: [{ method: "get", summary: "Read health records share (sharing:manage)", auth: "session" }, { method: "post", summary: "Create / execute health records share (sharing:manage)", auth: "session" }] },
  { path: "/api/health-records/share/{id}", tag: "Connected Care", params: ["id"], ops: [{ method: "delete", summary: "Delete / revoke health records share by id (sharing:manage)", auth: "session" }] },
  { path: "/api/hic/consents", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic consents (hic:read)", auth: "session" }, { method: "post", summary: "Create / execute hic consents (hic:consent_write)", auth: "session" }] },
  { path: "/api/hic/credentials", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic credentials (hic:read)", auth: "session" }, { method: "post", summary: "Create / execute hic credentials (hic:credentials_manage)", auth: "session" }] },
  { path: "/api/hic/credentials/{id}", tag: "HIC & Mental Health", params: ["id"], ops: [{ method: "patch", summary: "Update hic credentials by id (hic:credentials_manage)", auth: "session" }] },
  { path: "/api/hic/mental-health/assessments", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic mental health assessments (hic:mental_health_read)", auth: "session" }, { method: "post", summary: "Create / execute hic mental health assessments (hic:mental_health_write)", auth: "session" }] },
  { path: "/api/hic/mental-health/break-glass", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic mental health break glass (hic:mh_grant_manage)", auth: "session" }, { method: "post", summary: "Create / execute hic mental health break glass (hic:mh_grant_manage)", auth: "session" }] },
  { path: "/api/hic/mental-health/break-glass/{id}/decide", tag: "HIC & Mental Health", params: ["id"], ops: [{ method: "post", summary: "Create / execute hic mental health break glass by id decide (hic:mh_grant_manage)", auth: "session" }] },
  { path: "/api/hic/mental-health/grants", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic mental health grants (hic:mh_grant_manage)", auth: "session" }, { method: "post", summary: "Create / execute hic mental health grants (hic:mh_grant_manage)", auth: "session" }, { method: "patch", summary: "Update hic mental health grants (hic:mh_grant_manage)", auth: "session" }] },
  { path: "/api/hic/mental-health/notes", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic mental health notes (hic:mental_health_read)", auth: "session" }, { method: "post", summary: "Create / execute hic mental health notes (hic:mental_health_write)", auth: "session" }] },
  { path: "/api/hic/nutrition/assessments", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic nutrition assessments (hic:read)", auth: "session" }, { method: "post", summary: "Create / execute hic nutrition assessments (hic:plans_write)", auth: "session" }] },
  { path: "/api/hic/nutrition/plans", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic nutrition plans (hic:read)", auth: "session" }, { method: "post", summary: "Create / execute hic nutrition plans (hic:plans_write)", auth: "session" }] },
  { path: "/api/hic/referrals", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic referrals (hic:read)", auth: "session" }, { method: "post", summary: "Create / execute hic referrals (hic:referrals_manage)", auth: "session" }] },
  { path: "/api/hic/referrals/{id}/resolve", tag: "HIC & Mental Health", params: ["id"], ops: [{ method: "post", summary: "Create / execute hic referrals by id resolve (hic:referrals_manage)", auth: "session" }] },
  { path: "/api/hic/reviews", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic reviews (hic:read)", auth: "session" }, { method: "post", summary: "Create / execute hic reviews (hic:plans_review)", auth: "session" }] },
  { path: "/api/hic/reviews/stalled", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic reviews stalled (hic:read)", auth: "session" }] },
  { path: "/api/hic/services", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic services (hic:read)", auth: "session" }, { method: "post", summary: "Create / execute hic services (hic:credentials_manage)", auth: "session" }] },
  { path: "/api/hic/wellness/assessments", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic wellness assessments (hic:read)", auth: "session" }, { method: "post", summary: "Create / execute hic wellness assessments (hic:plans_write)", auth: "session" }] },
  { path: "/api/hic/wellness/group-sessions", tag: "HIC & Mental Health", ops: [{ method: "get", summary: "Read hic wellness group sessions (hic:read)", auth: "session" }, { method: "post", summary: "Create / execute hic wellness group sessions (hic:group_manage)", auth: "session" }] },
  { path: "/api/hic/wellness/group-sessions/{id}/check-in", tag: "HIC & Mental Health", params: ["id"], ops: [{ method: "post", summary: "Create / execute hic wellness group sessions by id check in (hic:group_manage)", auth: "session" }] },
  { path: "/api/hic/wellness/group-sessions/{id}/lock", tag: "HIC & Mental Health", params: ["id"], ops: [{ method: "post", summary: "Create / execute hic wellness group sessions by id lock (hic:group_manage)", auth: "session" }] },
  { path: "/api/interoperability/abdm-consents", tag: "Interoperability & FHIR", ops: [{ method: "get", summary: "Read interoperability abdm consents (abdm:consent_manage)", auth: "session" }, { method: "post", summary: "Create / execute interoperability abdm consents (abdm:consent_manage)", auth: "session" }] },
  { path: "/api/interoperability/abdm-consents/{id}/revoke", tag: "Interoperability & FHIR", params: ["id"], ops: [{ method: "post", summary: "Create / execute interoperability abdm consents by id revoke (abdm:consent_manage)", auth: "session" }] },
  { path: "/api/interoperability/fhir/patient/{id}", tag: "Interoperability & FHIR", params: ["id"], ops: [{ method: "get", summary: "Read interoperability fhir patient by id (hic:fhir_export)", auth: "session" }] },
  { path: "/api/interoperability/outbox", tag: "Interoperability & FHIR", ops: [{ method: "get", summary: "Read interoperability outbox (outbox:manage)", auth: "session" }, { method: "post", summary: "Create / execute interoperability outbox (outbox:manage)", auth: "session" }] },
  { path: "/api/kiosk/book", tag: "Kiosk & Public Access", ops: [{ method: "post", summary: "Create / execute kiosk book", auth: "kiosk" }] },
  { path: "/api/kiosk/check-in", tag: "Kiosk & Public Access", ops: [{ method: "post", summary: "Create / execute kiosk check in", auth: "kiosk" }] },
  { path: "/api/kiosk/slots", tag: "Kiosk & Public Access", ops: [{ method: "get", summary: "Read kiosk slots", auth: "kiosk" }] },
  { path: "/api/kiosks", tag: "Kiosk & Public Access", ops: [{ method: "get", summary: "Read kiosks (schedules:read)", auth: "session" }, { method: "post", summary: "Create / execute kiosks (kiosks:manage)", auth: "session" }] },
  { path: "/api/kiosks/{id}/revoke", tag: "Kiosk & Public Access", params: ["id"], ops: [{ method: "post", summary: "Create / execute kiosks by id revoke (kiosks:manage)", auth: "session" }] },
  { path: "/api/lab/orders", tag: "Laboratory (LIS)", ops: [{ method: "get", summary: "Read lab orders (lab:read)", auth: "session" }, { method: "post", summary: "Create / execute lab orders (lab:order)", auth: "session" }] },
  { path: "/api/lab/orders/{id}/ack-critical", tag: "Laboratory (LIS)", params: ["id"], ops: [{ method: "post", summary: "Create / execute lab orders by id ack critical (lab:critical_ack)", auth: "session" }] },
  { path: "/api/lab/orders/{id}/results", tag: "Laboratory (LIS)", params: ["id"], ops: [{ method: "post", summary: "Create / execute lab orders by id results (lab:manage)", auth: "session" }] },
  { path: "/api/lab/orders/{id}/status", tag: "Laboratory (LIS)", params: ["id"], ops: [{ method: "post", summary: "Create / execute lab orders by id status (lab:manage)", auth: "session" }] },
  { path: "/api/lab/tests", tag: "Laboratory (LIS)", ops: [{ method: "get", summary: "Read lab tests (lab:read)", auth: "session" }, { method: "post", summary: "Create / execute lab tests (lab:manage)", auth: "session" }] },
  { path: "/api/metrics", tag: "Observability", ops: [{ method: "get", summary: "Read metrics (audit:read)", auth: "session" }] },
  { path: "/api/notifications/consent", tag: "Notifications", ops: [{ method: "get", summary: "Read notifications consent (patients:write)", auth: "session" }, { method: "post", summary: "Create / execute notifications consent (patients:write)", auth: "session" }] },
  { path: "/api/openapi", tag: "System", ops: [{ method: "get", summary: "Read openapi (authenticated)", auth: "session" }] },
  { path: "/api/operations/action-board", tag: "Operations", ops: [{ method: "get", summary: "Read operations action board (reports:read)", auth: "session" }] },
  { path: "/api/ops/ambulances", tag: "Emergency & Ops", ops: [{ method: "get", summary: "Read ops ambulances (wards:read)", auth: "session" }, { method: "post", summary: "Create / execute ops ambulances (wards:manage)", auth: "session" }] },
  { path: "/api/ops/ambulances/dispatch", tag: "Emergency & Ops", ops: [{ method: "post", summary: "Create / execute ops ambulances dispatch (wards:manage)", auth: "session" }] },
  { path: "/api/ops/blood-bank", tag: "Emergency & Ops", ops: [{ method: "get", summary: "Read ops blood bank (wards:read)", auth: "session" }, { method: "post", summary: "Create / execute ops blood bank (wards:manage)", auth: "session" }] },
  { path: "/api/ops/blood-bank/{id}/issue", tag: "Emergency & Ops", params: ["id"], ops: [{ method: "post", summary: "Create / execute ops blood bank by id issue (wards:manage)", auth: "session" }] },
  { path: "/api/ops/blood-donors", tag: "Emergency & Ops", ops: [{ method: "get", summary: "Read ops blood donors (coordination:registry_manage)", auth: "session" }, { method: "post", summary: "Create / execute ops blood donors (coordination:registry_manage)", auth: "session" }] },
  { path: "/api/ops/emergency-transfers", tag: "Emergency & Ops", ops: [{ method: "get", summary: "Read ops emergency transfers (emergency:transfer_manage)", auth: "session" }, { method: "post", summary: "Create / execute ops emergency transfers (emergency:transfer_manage)", auth: "session" }] },
  { path: "/api/ops/emergency-transfers/{id}/status", tag: "Emergency & Ops", params: ["id"], ops: [{ method: "post", summary: "Create / execute ops emergency transfers by id status (emergency:transfer_manage)", auth: "session" }] },
  { path: "/api/ops/organ-referrals", tag: "Emergency & Ops", ops: [{ method: "get", summary: "Read ops organ referrals (coordination:registry_manage)", auth: "session" }, { method: "post", summary: "Create / execute ops organ referrals (coordination:registry_manage)", auth: "session" }] },
  { path: "/api/ops/ot", tag: "Emergency & Ops", ops: [{ method: "get", summary: "Read ops ot (admissions:read)", auth: "session" }, { method: "post", summary: "Create / execute ops ot (wards:manage)", auth: "session" }] },
  { path: "/api/patients", tag: "Patients & EHR", ops: [{ method: "get", summary: "Read patients (patients:read)", auth: "session" }, { method: "post", summary: "Create / execute patients (patients:write)", auth: "session" }] },
  { path: "/api/patients/{id}", tag: "Patients & EHR", params: ["id"], ops: [{ method: "get", summary: "Read patients by id (patients:read)", auth: "session" }, { method: "patch", summary: "Update patients by id (patients:write)", auth: "session" }] },
  { path: "/api/patients/{id}/360", tag: "Patients & EHR", params: ["id"], ops: [{ method: "get", summary: "Read patients by id 360 (patients:read)", auth: "session" }] },
  { path: "/api/patients/{id}/allergies", tag: "Patients & EHR", params: ["id"], ops: [{ method: "get", summary: "Read patients by id allergies (consultations:read)", auth: "session" }, { method: "post", summary: "Create / execute patients by id allergies (allergies:write)", auth: "session" }] },
  { path: "/api/patients/{id}/allergies/{allergyId}", tag: "Patients & EHR", params: ["id","allergyId"], ops: [{ method: "patch", summary: "Update patients by id allergies by allergyId (allergies:write)", auth: "session" }] },
  { path: "/api/patients/{id}/conditions", tag: "Patients & EHR", params: ["id"], ops: [{ method: "get", summary: "Read patients by id conditions (consultations:read)", auth: "session" }, { method: "post", summary: "Create / execute patients by id conditions (ehr:conditions_write)", auth: "session" }] },
  { path: "/api/patients/{id}/conditions/{conditionId}", tag: "Patients & EHR", params: ["id","conditionId"], ops: [{ method: "patch", summary: "Update patients by id conditions by conditionId (ehr:conditions_write)", auth: "session" }] },
  { path: "/api/patients/{id}/documents", tag: "Patients & EHR", params: ["id"], ops: [{ method: "get", summary: "Read patients by id documents (documents:read)", auth: "session" }, { method: "post", summary: "Create / execute patients by id documents (documents:write)", auth: "session" }] },
  { path: "/api/patients/{id}/documents/{documentId}", tag: "Patients & EHR", params: ["id","documentId"], ops: [{ method: "get", summary: "Read patients by id documents by documentId (documents:read)", auth: "session" }] },
  { path: "/api/patients/{id}/journey", tag: "Patients & EHR", params: ["id"], ops: [{ method: "get", summary: "Read patients by id journey (patients:read)", auth: "session" }] },
  { path: "/api/patients/{id}/med-reconciliation", tag: "Patients & EHR", params: ["id"], ops: [{ method: "get", summary: "Read patients by id med reconciliation (clinical:alerts_manage)", auth: "session" }, { method: "post", summary: "Create / execute patients by id med reconciliation (clinical:alerts_manage)", auth: "session" }] },
  { path: "/api/patients/{id}/medications", tag: "Patients & EHR", params: ["id"], ops: [{ method: "get", summary: "Read patients by id medications (consultations:read)", auth: "session" }, { method: "post", summary: "Create / execute patients by id medications (ehr:conditions_write)", auth: "session" }] },
  { path: "/api/patients/{id}/medications/{medicationId}", tag: "Patients & EHR", params: ["id","medicationId"], ops: [{ method: "patch", summary: "Update patients by id medications by medicationId (ehr:conditions_write)", auth: "session" }] },
  { path: "/api/patients/{id}/safety-summary", tag: "Patients & EHR", params: ["id"], ops: [{ method: "get", summary: "Read patients by id safety summary (consultations:read)", auth: "session" }] },
  { path: "/api/patients/{id}/vitals", tag: "Patients & EHR", params: ["id"], ops: [{ method: "get", summary: "Read patients by id vitals (patients:read)", auth: "session" }, { method: "post", summary: "Create / execute patients by id vitals (vitals:write)", auth: "session" }] },
  { path: "/api/patients/merge", tag: "Patients & EHR", ops: [{ method: "post", summary: "Create / execute patients merge (patients:merge)", auth: "session" }] },
  { path: "/api/patients/unmerge", tag: "Patients & EHR", ops: [{ method: "post", summary: "Create / execute patients unmerge (patients:merge)", auth: "session" }] },
  { path: "/api/pharmacy/affordability", tag: "Pharmacy", ops: [{ method: "get", summary: "Read pharmacy affordability (pharmacy:read)", auth: "session" }] },
  { path: "/api/pharmacy/batches", tag: "Pharmacy", ops: [{ method: "get", summary: "Read pharmacy batches (pharmacy:read)", auth: "session" }, { method: "post", summary: "Create / execute pharmacy batches (pharmacy:manage)", auth: "session" }] },
  { path: "/api/pharmacy/batches/{id}/recall", tag: "Pharmacy", params: ["id"], ops: [{ method: "post", summary: "Create / execute pharmacy batches by id recall (pharmacy:manage)", auth: "session" }] },
  { path: "/api/pharmacy/catalog", tag: "Pharmacy", ops: [{ method: "get", summary: "Read pharmacy catalog (pharmacy:read)", auth: "session" }, { method: "post", summary: "Create / execute pharmacy catalog (pharmacy:manage)", auth: "session" }] },
  { path: "/api/pharmacy/dispenses", tag: "Pharmacy", ops: [{ method: "get", summary: "Read pharmacy dispenses (pharmacy:read)", auth: "session" }, { method: "post", summary: "Create / execute pharmacy dispenses (pharmacy:dispense)", auth: "session" }] },
  { path: "/api/pharmacy/purchase-orders", tag: "Pharmacy", ops: [{ method: "get", summary: "Read pharmacy purchase orders (pharmacy:read)", auth: "session" }, { method: "post", summary: "Create / execute pharmacy purchase orders (pharmacy:manage)", auth: "session" }] },
  { path: "/api/pharmacy/purchase-orders/{id}/receive", tag: "Pharmacy", params: ["id"], ops: [{ method: "post", summary: "Create / execute pharmacy purchase orders by id receive (pharmacy:manage)", auth: "session" }] },
  { path: "/api/platform/approvals", tag: "Platform Control Plane", ops: [{ method: "post", summary: "Create / execute platform approvals (PLATFORM_AUTH)", auth: "platform" }] },
  { path: "/api/platform/approvals/{id}/decide", tag: "Platform Control Plane", params: ["id"], ops: [{ method: "post", summary: "Create / execute platform approvals by id decide (PLATFORM_AUTH)", auth: "platform" }] },
  { path: "/api/platform/approvals/{id}/execute", tag: "Platform Control Plane", params: ["id"], ops: [{ method: "post", summary: "Create / execute platform approvals by id execute (PLATFORM_OWNER)", auth: "platform" }] },
  { path: "/api/platform/auth/login", tag: "Platform Control Plane", ops: [{ method: "post", summary: "Create / execute platform auth login", auth: "public" }] },
  { path: "/api/platform/auth/logout", tag: "Platform Control Plane", ops: [{ method: "post", summary: "Create / execute platform auth logout", auth: "public" }] },
  { path: "/api/platform/auth/me", tag: "Platform Control Plane", ops: [{ method: "get", summary: "Read platform auth me (PLATFORM_AUTH)", auth: "platform" }] },
  { path: "/api/platform/auth/mfa/verify", tag: "Platform Control Plane", ops: [{ method: "post", summary: "Create / execute platform auth mfa verify", auth: "public" }] },
  { path: "/api/platform/auth/passkey/challenge", tag: "Platform Control Plane", ops: [{ method: "post", summary: "Create / execute platform auth passkey challenge", auth: "public" }] },
  { path: "/api/platform/auth/passkey/verify", tag: "Platform Control Plane", ops: [{ method: "post", summary: "Create / execute platform auth passkey verify", auth: "public" }] },
  { path: "/api/platform/auth/step-up", tag: "Platform Control Plane", ops: [{ method: "post", summary: "Create / execute platform auth step up (PLATFORM_AUTH)", auth: "platform" }] },
  { path: "/api/platform/features/{key}", tag: "Platform Control Plane", params: ["key"], ops: [{ method: "patch", summary: "Update platform features by key (PLATFORM_OWNER)", auth: "platform" }] },
  { path: "/api/platform/gate-check", tag: "Platform Control Plane", ops: [{ method: "get", summary: "Read platform gate check (PLATFORM_AUTH)", auth: "platform" }] },
  { path: "/api/platform/lockdown", tag: "Platform Control Plane", ops: [{ method: "post", summary: "Create / execute platform lockdown (PLATFORM_OWNER)", auth: "platform" }] },
  { path: "/api/platform/overview", tag: "Platform Control Plane", ops: [{ method: "get", summary: "Read platform overview (PLATFORM_AUTH)", auth: "platform" }] },
  { path: "/api/platform/sessions/{id}", tag: "Platform Control Plane", params: ["id"], ops: [{ method: "delete", summary: "Delete / revoke platform sessions by id (PLATFORM_AUTH)", auth: "platform" }] },
  { path: "/api/platform/showcase", tag: "Platform Control Plane", ops: [{ method: "get", summary: "Read owner-only pitch showcase catalog (PLATFORM_OWNER; synthetic fixtures only)", auth: "platform" }] },
  { path: "/api/platform/showcase/{key}", tag: "Platform Control Plane", params: ["key"], ops: [{ method: "post", summary: "Run owner-only deterministic pitch simulation (PLATFORM_OWNER; zero DB writes)", auth: "platform" }] },
  { path: "/api/portal/preview", tag: "Patient Portal", ops: [{ method: "get", summary: "Read portal preview (patients:read)", auth: "session" }] },
  { path: "/api/practitioners", tag: "Masters", ops: [{ method: "get", summary: "Read practitioners (doctors:read)", auth: "session" }] },
  { path: "/api/privacy/requests", tag: "DPDP & Privacy", ops: [{ method: "get", summary: "Read privacy requests (dpdp:requests_manage)", auth: "session" }, { method: "post", summary: "Create / execute privacy requests (dpdp:requests_manage)", auth: "session" }] },
  { path: "/api/privacy/requests/{id}/transition", tag: "DPDP & Privacy", params: ["id"], ops: [{ method: "post", summary: "Create / execute privacy requests by id transition (dpdp:requests_manage)", auth: "session" }] },
  { path: "/api/public/display/{facilityCode}", tag: "Public Access", params: ["facilityCode"], ops: [{ method: "get", summary: "Read public display by facilityCode", auth: "public" }] },
  { path: "/api/public/guest/book", tag: "Public Access", ops: [{ method: "post", summary: "Create / execute public guest book", auth: "public" }] },
  { path: "/api/public/guest/otp", tag: "Public Access", ops: [{ method: "post", summary: "Create / execute public guest otp", auth: "public" }] },
  { path: "/api/public/queue/{code}", tag: "Public Access", params: ["code"], ops: [{ method: "get", summary: "Read public queue by code", auth: "public" }] },
  { path: "/api/public/queue/{code}/cancel", tag: "Public Access", params: ["code"], ops: [{ method: "post", summary: "Create / execute public queue by code cancel", auth: "public" }] },
  { path: "/api/public/shared-records/redeem", tag: "Public Access", ops: [{ method: "post", summary: "Redeem consent-scoped shared record strictly via JSON body token (no-store, no-referrer, rate-limited, MH excluded)", auth: "public" }] },
  { path: "/api/public/slots", tag: "Public Access", ops: [{ method: "get", summary: "Read public slots", auth: "public" }] },
  { path: "/api/queue/sessions", tag: "OPD Queue", ops: [{ method: "get", summary: "Read queue sessions (queue:read)", auth: "session" }] },
  { path: "/api/queue/sessions/{id}", tag: "OPD Queue", params: ["id"], ops: [{ method: "get", summary: "Read queue sessions by id (queue:read)", auth: "session" }] },
  { path: "/api/queue/sessions/{id}/call-next", tag: "OPD Queue", params: ["id"], ops: [{ method: "post", summary: "Create / execute queue sessions by id call next (queue:operate)", auth: "session" }] },
  { path: "/api/reports/intelligence", tag: "Analytics & Reports", ops: [{ method: "get", summary: "Read reports intelligence (reports:read)", auth: "session" }] },
  { path: "/api/reports/overview", tag: "Analytics & Reports", ops: [{ method: "get", summary: "Read reports overview (reports:read)", auth: "session" }] },
  { path: "/api/rural/referrals", tag: "Rural & CHW", ops: [{ method: "get", summary: "Read rural referrals (rural:referrals_manage)", auth: "session" }, { method: "post", summary: "Create / execute rural referrals (rural:referrals_manage)", auth: "session" }] },
  { path: "/api/rural/referrals/{id}/status", tag: "Rural & CHW", params: ["id"], ops: [{ method: "post", summary: "Create / execute rural referrals by id status (rural:referrals_manage)", auth: "session" }] },
  { path: "/api/scheduling/announcement", tag: "OPD & Scheduling", ops: [{ method: "patch", summary: "Update scheduling announcement (schedules:manage)", auth: "session" }] },
  { path: "/api/scheduling/departments", tag: "OPD & Scheduling", ops: [{ method: "get", summary: "Read scheduling departments (schedules:read)", auth: "session" }] },
  { path: "/api/scheduling/exceptions", tag: "OPD & Scheduling", ops: [{ method: "get", summary: "Read scheduling exceptions (schedules:read)", auth: "session" }, { method: "post", summary: "Create / execute scheduling exceptions (schedules:manage)", auth: "session" }] },
  { path: "/api/scheduling/generate", tag: "OPD & Scheduling", ops: [{ method: "post", summary: "Create / execute scheduling generate (schedules:manage)", auth: "session" }] },
  { path: "/api/scheduling/policies", tag: "OPD & Scheduling", ops: [{ method: "get", summary: "Read scheduling policies (schedules:read)", auth: "session" }, { method: "post", summary: "Create / execute scheduling policies (schedules:manage)", auth: "session" }] },
  { path: "/api/scheduling/resources", tag: "OPD & Scheduling", ops: [{ method: "get", summary: "Read scheduling resources (schedules:read)", auth: "session" }, { method: "post", summary: "Create / execute scheduling resources (schedules:manage)", auth: "session" }] },
  { path: "/api/scheduling/rooms", tag: "OPD & Scheduling", ops: [{ method: "get", summary: "Read scheduling rooms (schedules:read)", auth: "session" }, { method: "post", summary: "Create / execute scheduling rooms (schedules:manage)", auth: "session" }] },
  { path: "/api/scheduling/slots", tag: "OPD & Scheduling", ops: [{ method: "get", summary: "Read scheduling slots (schedules:read)", auth: "session" }] },
  { path: "/api/scheduling/slots/{id}", tag: "OPD & Scheduling", params: ["id"], ops: [{ method: "patch", summary: "Update scheduling slots by id (schedules:manage)", auth: "session" }] },
  { path: "/api/scheduling/templates", tag: "OPD & Scheduling", ops: [{ method: "get", summary: "Read scheduling templates (schedules:read)", auth: "session" }, { method: "post", summary: "Create / execute scheduling templates (schedules:manage)", auth: "session" }] },
  { path: "/api/scheduling/templates/{id}", tag: "OPD & Scheduling", params: ["id"], ops: [{ method: "patch", summary: "Update scheduling templates by id (schedules:manage)", auth: "session" }] },
  { path: "/api/telemedicine/sessions", tag: "Telemedicine", ops: [{ method: "get", summary: "Read telemedicine sessions (consultations:read)", auth: "session" }, { method: "post", summary: "Create / execute telemedicine sessions (appointments:write)", auth: "session" }] },
  { path: "/api/telemedicine/sessions/{id}/transition", tag: "Telemedicine", params: ["id"], ops: [{ method: "post", summary: "Create / execute telemedicine sessions by id transition (consultations:write)", auth: "session" }] },
  { path: "/api/tokens/{id}/check-in", tag: "OPD Queue", params: ["id"], ops: [{ method: "post", summary: "Create / execute tokens by id check in (queue:operate)", auth: "session" }] },
  { path: "/api/tokens/{id}/transition", tag: "OPD Queue", params: ["id"], ops: [{ method: "post", summary: "Create / execute tokens by id transition (queue:operate)", auth: "session" }] },
  { path: "/api/tokens/issue", tag: "OPD Queue", ops: [{ method: "post", summary: "Create / execute tokens issue (appointments:write)", auth: "session" }] },
  { path: "/api/users", tag: "Auth & Users", ops: [{ method: "get", summary: "Read users (users:manage)", auth: "session" }, { method: "post", summary: "Create / execute users (users:manage)", auth: "session" }] },
  { path: "/api/users/{id}", tag: "Auth & Users", params: ["id"], ops: [{ method: "patch", summary: "Update users by id (users:manage)", auth: "session" }] },
  { path: "/api/waitlist", tag: "OPD & Scheduling", ops: [{ method: "get", summary: "Read waitlist (waitlist:manage)", auth: "session" }, { method: "post", summary: "Create / execute waitlist (waitlist:manage)", auth: "session" }] },
  { path: "/api/waitlist/{id}/accept", tag: "OPD & Scheduling", params: ["id"], ops: [{ method: "post", summary: "Create / execute waitlist by id accept (waitlist:manage)", auth: "session" }] },
  { path: "/api/waitlist/{id}/cancel", tag: "OPD & Scheduling", params: ["id"], ops: [{ method: "post", summary: "Create / execute waitlist by id cancel (waitlist:manage)", auth: "session" }] },
  { path: "/api/waitlist/expire", tag: "OPD & Scheduling", ops: [{ method: "post", summary: "Create / execute waitlist expire (waitlist:manage)", auth: "session" }] },
  { path: "/api/waitlist/health", tag: "OPD & Scheduling", ops: [{ method: "get", summary: "Read waitlist health (waitlist:manage)", auth: "session" }] },
  { path: "/api/waitlist/offer", tag: "OPD & Scheduling", ops: [{ method: "post", summary: "Create / execute waitlist offer (waitlist:manage)", auth: "session" }] },
  { path: "/api/wards", tag: "IPD & Admissions", ops: [{ method: "get", summary: "Read wards (wards:read)", auth: "session" }, { method: "post", summary: "Create / execute wards (wards:manage)", auth: "session" }] },
];

export function buildOpenApiSpec() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const entry of ROUTE_CATALOG) {
    const item: Record<string, unknown> = {};
    for (const op of entry.ops) {
      const security =
        op.auth === "public"
          ? []
          : op.auth === "platform"
            ? [{ platformCookie: [] }]
            : op.auth === "kiosk"
              ? [{ kioskDeviceToken: [] }]
              : op.auth === "cron"
                ? [{ cronBearer: [] }]
                : [{ sessionCookie: [] }];
      item[op.method] = {
        tags: [entry.tag],
        summary: op.summary,
        security,
        ...(entry.params && entry.params.length > 0
          ? {
              parameters: entry.params.map((name) => ({
                name,
                in: "path",
                required: true,
                schema: { type: "string" },
              })),
            }
          : {}),
        responses: {
          "200": { description: "OK (synthetic demonstration data; no-store)" },
          ...(op.method === "post" ? { "201": { description: "Created" } } : {}),
          "400": { description: "Validation error" },
          ...(op.auth !== "public"
            ? {
                "401": { description: "Authentication required" },
                "403": { description: "Forbidden by RBAC or tenant isolation" },
              }
            : {}),
          "404": { description: "Not found" },
          "409": { description: "Conflict / concurrency / state violation" },
          "429": { description: "Rate limit exceeded" },
        },
      };
    }
    paths[entry.path] = item;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: `${APP_BRAND_NAME} REST API`,
      version: APP_VERSION,
      description: `Unvalidated synthetic-data demonstration API covering all ${ROUTE_CATALOG.length} non-catchall routes (${269} HTTP operations). Unknown /api/* routes return JSON 404 via [...catchall]. ${NON_AFFILIATION_NOTICE}`,
      contact: {
        name: "Configure before public launch",
        email: PLACEHOLDER_CONTACT_EMAIL,
      },
    },
    "x-prototype-only": true,
    "x-clinical-validation": "UNVALIDATED",
    "x-release-verdict": "FAIL_HARD_HOLD",
    servers: [{ url: "/", description: "Active deployment origin" }],
    components: {
      securitySchemes: {
        sessionCookie: {
          type: "apiKey",
          in: "cookie",
          name: "__Host-hims_session",
          description: "HttpOnly SameSite=Lax JWT session cookie (hims_session fallback on local HTTP).",
        },
        platformCookie: {
          type: "apiKey",
          in: "cookie",
          name: "__Host-hos_platform_session",
          description: "Isolated non-clinical HttpOnly SameSite=Strict platform control-plane JWT cookie (hos_platform_session fallback on local HTTP).",
        },
        kioskDeviceToken: {
          type: "apiKey",
          in: "header",
          name: "x-kiosk-token",
          description: "Scoped kiosk device bearer token for facility kiosk terminals.",
        },
        cronBearer: {
          type: "http",
          scheme: "bearer",
          description: "CRON_SECRET authorization header for scheduled waitlist expiry.",
        },
      },
    },
    paths,
  };
}
