# Phase 18 — HIMSS Holistic & Integrative Care (HIC) Foundation Acceptance Criteria

**Status:** **`PROPOSED` — NOT IMPLEMENTED** *(Documentation only; branched from Batch E3 CI-green commit `fde536a`.)*
**Governing ADR:** [ADR-032](../decisions.md) · **Planned Hazards:** `CH-08`–`CH-17` (all **`UNVALIDATED`**) in [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md)
**Prerequisite:** Phase 18 implementation **must not** begin until Batch E3 release prerequisites are satisfied and architectural, security, legal (Indian healthcare counsel for credential categories/scopes & MHCA 2017/DPDP alignment), and clinical reviews approve `ADR-032`.

> **Boundary Reminder:** Keep `Phase 18 (Foundation)` narrow and independently gated. Do **not** pull Phases 19–23 features into Phase 18. Every Phase 18 PR runs against disposable UTC `postgres:18` and real `hims_app` / `hims_audit_reader` roles.

---

## 1. Phase 18–23 Independently Gated Roadmap

| Phase | Scope | Exit Gate |
| :--- | :--- | :--- |
| **18 — HIC Foundation** | `PractitionerCredential`, explicit `legacyGrandfathered*`, `assertPractitionerCapability`, 7-service `CareService` catalogue, `CareReferral` snapshots, `CareConsent`, service pricing & decline-refund rules, append-only versioned `CarePlan` skeleton, `CarePlanReview` conflict flags, `verify:credentials` | F1 acceptance suite below green + Phase 18 hazard review |
| **19 — Nutrition & Dietetics** | Dietary history, dedicated food-allergen synonym map & ack digest (`CH-10`), `DietPlan`/`DietPlanItem`, physician review gate (`CH-08`) | `CH-08`/`CH-10` clinician + dietitian + pharmacist sign-off |
| **20 — Yoga, Naturopathy, Fitness & Physiotherapy** | Functional assessments, `YogaProtocol`/`YogaProtocolItem`, physiotherapy plans, contraindication screening (`CH-11`), group session QR roster lock (`CH-12`) | `CH-11`/`CH-12` AYUSH/physio/clinician sign-off |
| **21 — Mental Health & Confidential Records** | `MentalHealthNote`, `withMentalHealthTransaction(ctx)` (4 GUCs), role-scoped RLS, `MH_ACCESS_GRANT` break-glass, `MH_NOTE_READ`/`EXPORT`/`AMEND` audit, licensed/validated `PHQ-9`/`GAD-7` (`CH-13`), operational crisis protocol in `CLINICAL_SAFETY_MANUAL` (`CH-14`) | Legal (MHCA 2017/DPDP) + RCI/psychiatrist sign-off on `CH-13`/`CH-14`/`CH-16` |
| **22 — Preventive Medicine & Integrated Care Reviews** | Longitudinal wellness tracking, multidisciplinary review workflows, `>24h` stalled-encounter analytics, cross-service reporting | Medical director + SOP sign-off |
| **23 — ABDM / FHIR Integration & Reporting** | Consent-aware exchange, ABDM/FHIR resources, strict space-free UCUM codes (`10*-1.Cel`, `0.1.cm`), optional `Doctor` model rename evaluation | Interoperability certification & security re-audit |

---

## 2. Phase 18 Foundation (F1) — Proposed Schema & Authorization Contracts

### A. Explicit Pre-Cutover Grandfather Clause (`Doctor`)
Proposed additive fields on existing `Doctor` table (table name retained; `/api/practitioners` alias at API layer):
- `practitionerType` (coarse display/routing enum: `ALLOPATHIC`, `DIETETICS`, `YOGA_NATUROPATHY`, `PHYSIOTHERAPY`, `MENTAL_HEALTH`, `PREVENTIVE_MEDICINE`, `LIFESTYLE_COUNSELLING`)
- `legacyGrandfathered Boolean @default(false)`
- `legacyGrandfatheredAt DateTime?`
- `legacyGrandfatheredUntil DateTime?`
- `legacyGrandfatheredApprovedById String?`
- **Proposed SQL `CHECK` constraint:** When `legacyGrandfathered = true`, `legacyGrandfatheredAt`, `legacyGrandfatheredUntil`, and `legacyGrandfatheredApprovedById` **must** all be `NOT NULL`, `legacyGrandfatheredUntil > legacyGrandfatheredAt`, and `practitionerType = 'ALLOPATHIC'`.
- Newly created practitioners **always** start with `legacyGrandfathered = false`. Expired `legacyGrandfatheredUntil` immediately terminates the exception while preserving historical signed records.

### B. Credential Lifecycle & Authority Matrix
- `PractitionerCredential` statuses: `PENDING`, `VERIFIED`, `EXPIRED`, `REJECTED`, `SUSPENDED`, `REVALIDATION_REQUIRED`.
- Required metadata: `credentialType` (incl. `PSYCHIATRIST_MD`, `CLINICAL_PSYCHOLOGIST_RCI`, `COUNSELLOR_UNREGULATED` — distinct tiers under `MENTAL_HEALTH`), `issuingBody`, `registrationNumber`, `jurisdiction`, `issuedAt`, `expiresAt`, `verifiedById`, `verifiedAt`, `evidenceReference`, `lastRevalidatedAt`.
- `assertPractitionerCapability(actor, capability)` checks **all five**: (1) verified unexpired credential (or unexpired approved `legacyGrandfathered`), (2) active facility privilege / `FacilityMembership`, (3) permitted practitioner scope, (4) care relationship, and (5) encounter context. Credential eligibility **never** bypasses scope or care relationship.
- Live credential state is resolved in `load_session_user_context` (never cached in JWT) and **rechecked inside the DB transaction at signing time**.

---

## 3. Testable Phase 18 F1 Acceptance Criteria (Definition of Done)

Every item below must ship with automated unit + real-PostgreSQL (`hims_app`, forced RLS) tests before Phase 18 exits:

### Credential Gating & Capability Authorization (`CH-09`)
1. [ ] Booking a `YOGA_NATUROPATHY` (or any non-`ALLOPATHIC`) practitioner with **zero** credential rows fails closed with `409 CREDENTIAL_UNVERIFIED`.
2. [ ] Booking with an `EXPIRED`, `REJECTED`, `SUSPENDED`, or `REVALIDATION_REQUIRED` credential returns `409 CREDENTIAL_UNVERIFIED` with a distinct machine-readable `reason` code (`CREDENTIAL_EXPIRED`, `CREDENTIAL_SUSPENDED`, etc.).
3. [ ] **Immediate signing-time invalidation:** A credential suspended or expired **after** booking cannot be used to sign a new regulated `CarePlan`; historical signed records remain intact, and the rejected signing attempt emits an audit event (zero sensitive payload leakage).
4. [ ] An explicitly approved, unexpired pre-cutover `ALLOPATHIC` account (`legacyGrandfathered = true`) retains all 16 legacy permissions (`authz-matrix.test.ts` remains green). A **newly created** `ALLOPATHIC` account with zero credentials cannot receive `legacyGrandfathered = true` and fails closed.
5. [ ] Expired `legacyGrandfatheredUntil` revokes the legacy exception immediately while preserving historical records.
6. [ ] `npm run verify:credentials` enumerates **every** grandfathered account (with approver & expiry) and **fails CI** if any non-`ALLOPATHIC` (or non-grandfathered) active practitioner lacks a current `VERIFIED` credential.
7. [ ] SQL `CHECK` blocks inserting `legacyGrandfathered = true` with null `At`/`Until`/`ApprovedById` or non-`ALLOPATHIC` `practitionerType` (`23514`).
8. [ ] Capability matrix tests verify an authenticated `DOCTOR`-role `YOGA_NATUROPATHY` or `DIETETICS` practitioner **cannot** prescribe medication, amend another practitioner's allopathic note, or write outside their permitted capability scope (`403`).

### Seven-Service Catalogue, Referral Snapshots & Exceptions (`CH-15`)
9. [ ] All `7` `CareService` categories are seeded/configurable per `(organizationId, facilityId)` with `ENABLE + FORCE RLS` and explicit `feePaise`.
10. [ ] `CareReferral` **snapshots** `mode` (`OPTIONAL`, `RECOMMENDED`, `REQUIRED_REVIEW`) and `requiredReviewKind` (`REQUIRED_ASSESSMENT`, `REQUIRED_ACKNOWLEDGEMENT`, `REQUIRED_TREATMENT`) at creation. Editing facility policy mid-encounter does **not** alter existing open referrals.
11. [ ] `REQUIRED_ASSESSMENT` and `REQUIRED_ACKNOWLEDGEMENT` block encounter `COMPLETE` with `409 REQUIRED_REVIEW_PENDING`, while leaving consultation **signing** unaffected. `REQUIRED_TREATMENT` blocks nothing.
12. [ ] **Emergency override:** Documented emergency clinical override bypasses `REQUIRED_REVIEW_PENDING` so urgent treatment or safety-critical discharge is never delayed, emitting a high-visibility audit event.
13. [ ] **Auditable exceptions:** `EXEMPTED` requires an authorized human actor + `>=5`-char reason and emits an audit event. `SERVICE_UNAVAILABLE` auto-clears the blocking gate **only** when the system confirms zero eligible active practitioners/slots exist, recording timestamp + facility context in encounter history (neither exception silently disappears).
14. [ ] Declining a referral requires a `>=5`-char reason and emits `CARE_REFERRAL_DECLINED` visible to the authorized care team. All optional services render **unchecked** by default.
15. [ ] Encounters stalled `>24h` on a required review surface cleanly in the stalled-encounter report.

### Consent, Cost Transparency & Billing Safety (`CH-15`)
16. [ ] `CareService.feePaise` is rendered and returned **before** `CareConsent` submission.
17. [ ] Declining a service **after** prepayment triggers an idempotent `REFUND` (`PaymentKind.REFUND`) + `CARE_REFERRAL_DECLINED` audit — never forfeiting payment.
18. [ ] `CareConsent` is versioned, revocable per service, supports English + Hindi (requiring native-speaker sign-off before real-patient use), and shares **zero** rows/tables with `NotificationConsent` (verified by PG test).

### Versioned Append-Only Care Plans, Conflict Flags & Slot Integrity (`CH-08`, `CH-17`)
19. [ ] `CarePlan` (and typed plan tables) carry `version`, `supersedesPlanId`, `effectiveAt`, `reviewStatus`, `authorCredentialId`, and `patientAckAt`. `hims_app` has `SELECT, INSERT` only — `UPDATE`/`DELETE` fails with `42501`, and `prevent_append_only_mutation()` blocks tampering even at trigger level.
20. [ ] Creating/updating an allied `CarePlan` never modifies any `PrescriptionItem` row (verified by DB invariant assertion).
21. [ ] Cross-professional conflicts surface as **`CarePlanReview`** review flags (detection only; zero automated resolution).
22. [ ] Referral bookings reuse the existing transactional `SlotInstance -> QueueSession -> Appointment -> QueueToken` engine with **zero oversell** under concurrent booking races, and return `409` when no eligible active practitioner exists in the facility.
23. [ ] Audit independence verified: `hims_app` cannot update/delete `AuditLog` entries recording sensitive-record reads or credential rejections (`42501`).

### Existing HIMSS Regression Gate
24. [ ] All existing Vitest, real-PG (`hims_app` + `hims_audit_reader`), Playwright E2E (EN + HI), `verify:pg-objects`, `verify:privileges`, `verify:invariants`, `audit:deps`, and `rollback-*.sql` checks remain green.

---

## 4. Explicitly Out of Phase 18 F1 Scope
- `PHQ-9` / `GAD-7` or any screening instrument (`Phase 21`)
- `MentalHealthNote`, `withMentalHealthTransaction(ctx)`, and `MH_ACCESS_GRANT` (`Phase 21`)
- Group wellness sessions & QR roster lock (`Phase 20`)
- Food-allergen synonym engine & full diet/yoga protocol workflows (`Phases 19–20`)
- Automated plan reconciliation / AI diagnosis / automated dosing / duty-rota scheduling (`Prohibited / Deferred`)
- ABDM / FHIR export & space-free UCUM migration (`Phase 23`)
- Any clinical safety claim of `VALIDATED` (every hazard `CH-08`–`CH-17` stays **`UNVALIDATED`** until practicing-clinician sign-off)
