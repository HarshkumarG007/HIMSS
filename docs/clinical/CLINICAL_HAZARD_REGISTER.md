# Clinical Hazard Register (`CLINICAL_HAZARD_REGISTER.md`)

**Scope:** HIMSS 2.0 Phase 17 — OPD Clinical Safety Foundation (`feat/himss-2-clinical-foundation`)  
**Safety Rule:** **Every hazard remains `UNVALIDATED` until independently reviewed and signed off by a practicing clinician** (doctor, nurse, or pharmacist as applicable) using synthetic workflows. Automated tests prove *software enforcement*, never *clinical adequacy*.

---

## Traceability Matrix

| ID | Clinical Hazard | Severity | Mitigation Design | Planned Code Control | Automated Verification | Clinical Validation Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **CH-01** | **Wrong-patient documentation or prescribing** | Critical | Display persistent patient identity strip (`Full Name · UHID · Age/DOB · Gender · Active Allergies`) above every consultation & prescription form before save | `PatientIdentityBanner` component + server-verified `appointment.patientId === consultation.patientId` within active `(orgId, facilityId)` | Playwright E2E assertion + service unit test (planned Phase 17 Step 4) | **`UNVALIDATED`** — Clinician sign-off pending |
| **CH-02** | **Medication prescribed against documented active allergy** | Critical | Surface active `PatientAllergy` records prominently; block save with `409 ALLERGY_CONFLICT_REQUIRES_ACK` on case-insensitive keyword match unless doctor enters `>=10`-char clinical override reason logged in `AuditLog` *(explicitly labeled keyword match, NOT full CDS/drug-interaction engine)* | `PatientAllergy` table + `saveConsultation` deterministic check + `PRESCRIPTION_ALLERGY_OVERRIDE` audit event | Unit + real-PG test verifying `409` block & `AuditLog` row (planned Phase 17 Step 4) | **`UNVALIDATED`** — Clinician/pharmacist sign-off pending |
| **CH-03** | **Silent alteration or deletion of signed clinical record** | Critical | Keep signed `Consultation` immutable (`CONSULTATION_LOCKED`); require append-only `ConsultationAmendment` rows preserving original text, author, reason (`>=10` chars), and signing timestamp | `ConsultationAmendment` table + `hims_app` append-only grants (`SELECT, INSERT` only — no `UPDATE`/`DELETE`) + immutable DB trigger | Real-PG ACL & byte-preservation test (planned Phase 17 Step 4) | **`UNVALIDATED`** — Clinician sign-off pending |
| **CH-04** | **Cross-hospital / cross-facility patient record leakage** | Critical | Shared Postgres + mandatory tenant-scoped queries + `FORCE ROW LEVEL SECURITY` failing closed when `app.current_org_id` / `app.current_facility_id` is unset; explicit `FacilityMembership` check per request | `withTenantTransaction` (`set_config(..., true)`) + RLS policies + `lookup_user_for_login` | `tests/pg/tenant-rls.pg.test.ts` (unset GUC, cross-tenant CUID, pooled-conn reuse, revoked membership) | **`UNVALIDATED`** — Security + hospital governance review pending |
| **CH-05** | **Fragmented clinical history from duplicate patient records** | High | Non-destructive controlled merge (`mergedIntoPatientId`, `mergedByUserId`, `mergedAt`, `mergeReason`) locking both rows in canonical `ORDER BY id ASC`, blocking new visits on merged source (`409 PATIENT_MERGED`) | `mergePatients` transactional service + `Patient` merge columns + `PATIENT_MERGED` audit event | Real-PG deadlock-free race + cycle-rejection + `409` booking block test (planned Phase 17 Step 4) | **`UNVALIDATED`** — Medical records / clinician sign-off pending |
| **CH-06** | **Implausible or unit-ambiguous vital signs** | High | Store vitals with explicit UCUM-aligned integer units (`mmHg`, `bpm`, `deci-°C`, `breaths/min`, `%`, `grams`, `mm`), measurement timestamp, and source | `PatientVital` table + SQL `CHECK` physiological sanity bounds + Zod strict validation | Unit + real-PG `CHECK` violation tests (planned Phase 17 Step 4) | **`UNVALIDATED`** — Nursing / physician sign-off pending |
| **CH-07** | **Unvalidated automated clinical recommendations / dosing** | Critical | Explicitly prohibit AI diagnosis, treatment suggestions, or automated dosing calculations in Phase 17 scope | Architecture policy (`ADR-029`) — zero LLM/CDS endpoints in `src/` | Code review & route inventory (`authz-matrix.test.ts`) | **`UNVALIDATED`** — Ongoing governance constraint (re-review CDSCO before adding any CDS) |

---

## Sign-Off Record Template (Complete Only After Real Clinician Walkthrough)

| Hazard ID | Reviewer Name & Registration # | Role / Specialty | Date (IST) | Synthetic Scenarios Tested | Signature / Reference | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `CH-01`–`CH-07` | _Pending_ | _Practicing Doctor / Nurse / Pharmacist_ | _Pending_ | _Pending_ | _Pending_ | **`UNVALIDATED`** |
