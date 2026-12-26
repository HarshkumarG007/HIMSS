# CURRENT STATE AUDIT (`CURRENT_STATE_AUDIT.md`)

> **Task:** `HIMSS TASK 001 — REPOSITORY TRUTH SYNCHRONIZATION (REFRESHED @ v0.8.1)`  
> **Authoritative Baseline Commit:** `main` @ `f8a38c1f88084d52268f85e577eaddcb142fcab3` (`v0.8.1-owner-cli-and-approval-ui`)  
> **Generated On Branch:** `docs/truth-sync-v081-f8a38c1` (docs-only refresh; zero code, schema, test, or migration diffs vs `f8a38c1`)  
> **Measurement Split:** Static file/schema/route/test counts are **Git-derived @ `f8a38c1`**. Live PostgreSQL catalog counts (`102` `ENABLE+FORCE RLS` tables, `173` `CHECK` constraints, `22` sequences, `51` pinned DB functions, `32` triggers, `26` append-only grant checks, `hims_platform` 6-table/14-RPC least privilege) were verified via `verify:pg-objects` and `verify-privileges.ts --require-platform-role` against **isolated Neon branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, `52` migrations) @ `2026-12-26 IST`** — zero connection strings, credentials, or PHI included.  
> **Generated At:** `2026-12-26 IST` (programmatically extracted from repository source — zero hand-typed counts)  
> **Production Release Verdict:** **`FAIL / HARD RELEASE HOLD`** (`RB-01`–`RB-10` open; `CH-01`–`CH-17` + proposed `CH-18`–`CH-22` all `UNVALIDATED`)  
> **Production Database:** Neon `production` (`br-snowy-mountain-avv99u0g`) — **UNTOUCHED at `16` migrations**  
> **Isolated Dev Database:** Neon `himss2-dev` (`br-lucky-queen-avvzdh6e`) — **`52` migrations applied** (`17/17` `PlatformFeaturePolicy` flags `false`; backup `br-jolly-unit-avc5ugll`)  
> **Live Production Branch:** `release/production` @ `06c03ca` (`0 ahead, 140 behind main`, protected Vercel Production Branch)  

---

## 1. Executive Verifiable Summary

| Inventory Metric | Exact Count @ `f8a38c1` | Source Classification | Source Location |
| :--- | :---: | :--- | :--- |
| Prisma Models | **`106`** | Git-derived (`f8a38c1`) | `prisma/schema.prisma` (`+8` `Platform*` models since `5110c77`) |
| Prisma Enums | **`91`** | Git-derived (`f8a38c1`) | `prisma/schema.prisma` (`+4` `Platform*` enums since `5110c77`) |
| `UserRole` Values | **`8`** | Git-derived (`f8a38c1`) | `prisma/schema.prisma` (`ADMIN, RECEPTION, DOCTOR, NURSE, PHARMACIST, LAB_TECH, BILLING_CLERK, PRIVACY_OFFICER`) |
| RBAC Permission Keys | **`74`** | Git-derived (`f8a38c1`) | `src/lib/rbac.ts` |
| SQL Migrations (`prisma/migrations/`) | **`52`** | Git-derived (`f8a38c1`) | `#1` `20261215000000_init` → `#52` `20270124000000_task002_platform_owner_governance` |
| `ENABLE+FORCE ROW LEVEL SECURITY` Tables | **`102`** | **Live DB Catalog** (`himss2-dev` / `br-lucky-queen-avvzdh6e`) | `verify:pg-objects` post-Migration `#52` |
| Pinned DB Functions / Triggers | **`51` / `32`** | **Live DB Catalog** (`himss2-dev` / `br-lucky-queen-avvzdh6e`) | `verify:pg-objects` (`173` `CHECK` constraints, `22` sequences, `26` append-only checks) |
| Runtime-Gated Hospital Route Files | **`38`** | Git-derived (`f8a38c1`) | `assertHospitalFeatureEnabled` (`10` documented safety-critical/care-continuity exemptions) |
| Rollback SQL Scripts | **`34`** | Git-derived (`f8a38c1`) | `prisma/sql/rollback*.sql` (`+rollback-task002-platform-governance.sql`) |
| Domain Services | **`41`** | Git-derived (`f8a38c1`) | `src/services/*.ts` (`+platform-governance-service.ts`) |
| Next.js `page.tsx` Routes | **`59`** | Git-derived (`f8a38c1`) | Dashboard: `39` · Auth: `3` · Print: `5` · Public/Platform/Other: `12` |
| API `route.ts` Files | **`200`** | Git-derived (`f8a38c1`) | `199` non-catchall + `1` `[...catchall]` |
| API HTTP Handler Exports | **`271`** | Git-derived (`f8a38c1`) | Non-catchall (`GET:110, POST:142, PUT:0, PATCH:16, DELETE:3`); `276` pairs in `authz-matrix.test.ts` |
| Unit Test Files (`tests/unit/`) | **`74`** | Git-derived (`f8a38c1`) | Vitest (`83` total files, **`361/361`** tests in `CI #108`) |
| Integration Test Files (`tests/integration/`) | **`9`** | Git-derived (`f8a38c1`) | Vitest (incl. `authz-matrix.test.ts` `276 × 8` roles + `platform-showcase-auth.test.ts`) |
| Real PostgreSQL 18 Suites (`tests/pg/`) | **`35`** | Git-derived (`f8a38c1`) | CI `pg-verify` (`33/33 + 2/2` = `35`, `134/134 + 8/8` tests) |
| Playwright E2E Python Scripts (`tests/e2e/`) | **`4`** | Git-derived (`f8a38c1`) | CI `browser-verify` (incl. `/platform-admin` & `/platform-admin/showcase` checks) |

### Key Merge Chain & Recent Baseline Tags (`main` @ `f8a38c1`)
- `5110c77` (`v0.6.0-tier2-prototype` era) → `229dbc8` (`PR #17`, M1 docs truth sync) → `5ddbdae` (`PR #18`, `v0.7.0-task002-1-control-plane`, Migration `#52` + `hims_platform`) → `9f72dd8` (`PR #19`, M3 zero-migration foundations) → `7cb6728` (`PR #20`, `v0.8.0-m3-foundations-and-showcase`, `PLATFORM_OWNER`-only `GAP-01`–`GAP-08` pitch sandbox) → **`f8a38c1`** (`PR #21`, **`v0.8.1-owner-cli-and-approval-ui`**, safe owner provisioning CLI + P2-10 approval UI + Platform E2E).
- **CI Evidence on `main` @ `f8a38c1`:** `CI #108` (`51922002174`) — `5/5` verify jobs **PASS** (`verify` `2m 20s` / `83/83` / `361/361`, `pg-verify` `3m 2s`, `browser-verify` `2m 57s`, `onprem-docker-verify` `2m 26s`, `tauri-rust-verify` `1m 41s`; `pg-staging` skipped; `release` left waiting).

---

## 2. Recent Additions Since `5110c77` (`#52` & Zero-Migration Waves)

- **Added Prisma Models (`+8`):** `PlatformOwner`, `PlatformMfaChallenge`, `PlatformAuditChainState`, `PlatformSession`, `PlatformFeaturePolicy`, `PlatformGlobalLockdown`, `PlatformApprovalRequest`, `PlatformAuditEvent`
- **Added Prisma Enums (`+4`):** `PlatformRole`, `PlatformPrincipalStatus`, `PlatformApprovalStatus`, `PlatformAuditOutcome`
- **Added Migration (`#52`):** `20270124000000_task002_platform_owner_governance` (+ `prisma/sql/rollback-task002-platform-governance.sql`; clinical **Migration `#53+` eMAR remains UNAUTHORIZED**).
- **Added Pitch Showcase (`GAP-01`–`GAP-08`):** `/platform-admin/showcase` + `GET /api/platform/showcase` + `POST /api/platform/showcase/[key]` — strictly `PLATFORM_OWNER`-only, pure synthetic in-memory sandboxes (zero DB reads/writes, zero PHI, zero external calls).
- **Added Operator Provisioning CLI:** `scripts/provision-platform-owner.ts` (+ `src/lib/platform-security/provision-helper.ts`), requiring `CONFIRM_NON_PRODUCTION_PLATFORM_OWNER=yes`, `--target-host`, and `--out-file` outside repo root.

---

## 3. Earlier Baseline Reference Snapshot (`5110c77` Detailed Catalog — Preserved for Audit Lineage)

> Below retains the exhaustive `5110c77` table-by-table catalog (add the `8` `Platform*` models, `4` `Platform*` enums, Migration `#52`, `platform-governance-service.ts`, `/platform-admin` + `/platform-admin/showcase`, and `17` `api/platform/*` route files listed above for `f8a38c1` parity).

### Historical Prisma Schema Inventory @ `5110c77` (`98` Models, `87` Enums)

**Models (`98`):**  
`Organization`, `Facility`, `Department`, `FacilityMembership`, `User`, `Doctor`, `Patient`, `Appointment`, `Consultation`, `PrescriptionItem`, `Ward`, `Bed`, `Admission`, `Bill`, `BillItem`, `Payment`, `Discharge`, `AuditLog`, `AuditChainState`, `AuditExport`, `LoginAttempt`, `Room`, `Resource`, `PriorityPolicy`, `ScheduleTemplate`, `ScheduleException`, `SlotInstance`, `QueueSession`, `KioskDevice`, `QueueToken`, `QueueEvent`, `PatientAllergy`, `PatientVital`, `ConsultationAmendment`, `PatientMergeLog`, `WaitlistEntry`, `NotificationDelivery`, `OtpChallenge`, `NotificationConsent`, `UserMfaFactor`, `UserMfaRecoveryCode`, `MfaChallenge`, `PasswordResetToken`, `PractitionerCredential`, `CareService`, `CareReferral`, `CareConsent`, `DietaryAssessment`, `CarePlan`, `CarePlanItem`, `PhysioYogaAssessment`, `GroupSession`, `GroupSessionAttendee`, `MentalHealthAccessGrant`, `MentalHealthNote`, `WellnessAssessment`, `CarePlanReview`, `PatientCondition`, `ActiveMedication`, `PatientDocument`, `MedicationCatalog`, `PharmacyBatch`, `PurchaseOrder`, `GoodsReceipt`, `PharmacyDispense`, `LabTestCatalog`, `LabOrder`, `LabResult`, `TariffItem`, `InsuranceClaim`, `CashDrawerShift`, `TeleconsultSession`, `OtBooking`, `BloodUnit`, `AmbulanceUnit`, `AmbulanceDispatch`, `IcuFlowsheetEntry`, `ImmunizationRecord`, `NotifiableDiseaseCase`, `FieldDraftSubmission`, `DataPrincipalRequest`, `BreakGlassRequest`, `IntegrationOutboxEvent`, `AiDraftReview`, `FollowUpReminder`, `AbdmConsentRecord`, `ClinicalAlert`, `ClinicalAlertEvent`, `TreatmentCostEstimate`, `AssistanceApplication`, `EmergencyTransfer`, `RuralClinicReferral`, `ClinicalIncident`, `SharedHealthRecordGrant`, `VoluntaryBloodDonor`, `OrganReferralLog`, `MedicationReconciliation`, `PatientReportedOutcome`

**Enums (`87`):**  
`UserRole`, `Gender`, `AppointmentStatus`, `WardType`, `BedType`, `BedStatus`, `AdmissionStatus`, `PaymentStatus`, `BillItemCategory`, `PaymentMode`, `PaymentKind`, `RoomStatus`, `ResourceKind`, `ScheduleExceptionKind`, `SlotStatus`, `QueueSessionStatus`, `AppointmentChannel`, `VisitType`, `QueueTokenStatus`, `QueuePriorityBand`, `QueueEventType`, `AllergySeverity`, `AllergyStatus`, `VitalFlag`, `WaitlistStatus`, `PatientMergeEventType`, `NotificationDeliveryStatus`, `OtpPurpose`, `PractitionerType`, `CredentialType`, `CredentialVerificationStatus`, `CareServiceCategory`, `ReferralMode`, `RequiredReviewKind`, `CareReferralStatus`, `CarePlanReviewStatus`, `CarePlanReviewDecision`, `GroupSessionStatus`, `ConditionCodeSystem`, `ConditionStatus`, `MedicationSource`, `MedicationStatus`, `PatientDocumentCategory`, `DocumentStorageDriver`, `DrugSchedule`, `PurchaseOrderStatus`, `LabOrderStatus`, `LabPriority`, `LabInterpretation`, `InsuranceClaimStatus`, `CashShiftStatus`, `TeleconsultStatus`, `OtBookingStatus`, `BloodGroup`, `BloodComponent`, `BloodUnitStatus`, `AmbulanceStatus`, `DispatchStatus`, `SurveillanceStatus`, `FieldDraftKind`, `FieldDraftStatus`, `DpdpRequestType`, `DpdpRequestStatus`, `BreakGlassStatus`, `OutboxEventStatus`, `AiEngineKind`, `AiProviderMode`, `AiDraftReviewStatus`, `FollowUpCategory`, `FollowUpStatus`, `AbdmConsentStatus`, `ClinicalAlertSeverity`, `ClinicalAlertStatus`, `MedRecStage`, `MedRecStatus`, `ClinicalAlertEventType`, `SchemeVerificationStatus`, `AssistanceStatus`, `EmergencyTransferStatus`, `RuralReferralUrgency`, `RuralReferralStatus`, `ClinicalIncidentCategory`, `ClinicalIncidentSeverity`, `RecordShareRecipientKind`, `RecordShareStatus`, `OrganAuthorityBody`, `OrganReferralStatus`

---

## 3. Migration Inventory (`51` Migrations) & Rollback Scripts (`33`)

> **Timestamp Prefix Note (`202701*`):** `23` migrations (`20270101000000_track3_mfa` → `20270123000000_slice17_shared_record_redeem_rpc`) use **synthetic sequential ordering prefixes** chosen for deterministic Prisma lexical sorting across stacked development slices — they are **not** future execution dates (audit date: `2026-12-26 IST`; actual execution timestamps live in `_prisma_migrations.finished_at`).

| # | Migration Directory |
| :---: | :--- |
| 1 | `20261215000000_init` |
| 2 | `20261216000000_financial_check_constraints` |
| 3 | `20261216100000_auth_audit_security_hardening` |
| 4 | `20261217000000_phase_e1_security_identity_concurrency` |
| 5 | `20261217010000_patient_nfkc_normalization` |
| 6 | `20261217020000_gate3_verified_query_indexes` |
| 7 | `20261217030000_payment_idempotency` |
| 8 | `20261217040000_privilege_separation_audit_guard` |
| 9 | `20261218000000_sequence_lock_free_counters` |
| 10 | `20261218010000_payment_status_no_charge_enum` |
| 11 | `20261218020000_batch1_correctness` |
| 12 | `20261218030000_audit_export_reader_grant` |
| 13 | `20261219000000_payment_kind_and_refund_audit` |
| 14 | `20261219010000_audit_log_hash_chain_trigger` |
| 15 | `20261219020000_serialize_audit_seq_in_chain_trigger` |
| 16 | `20261219030000_prevent_audit_seq_rewind` |
| 17 | `20261220000000_multi_tenant_rls_foundation` |
| 18 | `20261221000000_opd_scheduling_capacity_foundation` |
| 19 | `20261222000000_opd_token_queue_engine` |
| 20 | `20261223000000_slice_d_patient_access` |
| 21 | `20261224000000_slice_e_clinical_safety_waitlist` |
| 22 | `20261225000000_phase17_1_hardening` |
| 23 | `20261226000000_phase17_2_audit_remediation` |
| 24 | `20261227000000_phase17_3b_audit_integrity_v2` |
| 25 | `20261228000000_phase17_3c_cross_org_user_check` |
| 26 | `20261229000000_phase17_3d_otp_consent_hardening` |
| 27 | `20261230000000_batch_e2_active_doctor_and_hygiene` |
| 28 | `20261231000000_track3_facility_membership_check` |
| 29 | `20270101000000_track3_mfa` |
| 30 | `20270102000000_track3_password_reset` |
| 31 | `20270103000000_track3_security_review_fixes` |
| 32 | `20270104000000_track3_6_auth_mfa_hardening` |
| 33 | `20270105000000_phase18_hic_foundation` |
| 34 | `20270106000000_phase19_nutrition_dietetics` |
| 35 | `20270107000000_phase20_yoga_naturopathy_physio` |
| 36 | `20270108000000_phase21_22_mental_health_and_reviews` |
| 37 | `20270109000000_slice3_granular_user_roles` |
| 38 | `20270110000000_slice4_ehr_documents_lifecycle` |
| 39 | `20270111000000_slice6_pharmacy_inventory` |
| 40 | `20270112000000_slice7_lab_lis` |
| 41 | `20270113000000_slice8_revenue_masters` |
| 42 | `20270114000000_slice9_telemedicine` |
| 43 | `20270115000000_slice10_hospital_ops` |
| 44 | `20270116000000_slice11_14_complete_prototype` |
| 45 | `20270117000000_slice15_ai_assist_and_progression` |
| 46 | `20270118000000_slice16a_safety_continuity` |
| 47 | `20270119000000_slice16a_hardening` |
| 48 | `20270120000000_slice16b_affordability` |
| 49 | `20270121000000_slice16b_emergency_ops` |
| 50 | `20270122000000_slice17_rural_incidents_sharing_thota` |
| 51 | `20270123000000_slice17_shared_record_redeem_rpc` |

**Rollback SQL Scripts (`prisma/sql/`):**  
`rollback-batch-e2-active-doctor-and-hygiene.sql`, `rollback-hic-phases-18-22.sql`, `rollback-multi-tenant-rls.sql`, `rollback-phase17-1-hardening.sql`, `rollback-phase17-2-audit-remediation.sql`, `rollback-phase17-3b-audit-integrity-v2.sql`, `rollback-phase17-3c-cross-org-user-check.sql`, `rollback-phase17-3d-otp-consent-hardening.sql`, `rollback-privilege-separation.sql`, `rollback-slice-a-scheduling.sql`, `rollback-slice-b-queue.sql`, `rollback-slice-d-patient-access.sql`, `rollback-slice-e-clinical-safety.sql`, `rollback-slice10-ops.sql`, `rollback-slice11-14-complete.sql`, `rollback-slice15-ai-progression.sql`, `rollback-slice16a-hardening.sql`, `rollback-slice16a-safety-continuity.sql`, `rollback-slice16b-affordability.sql`, `rollback-slice16b-emergency-ops.sql`, `rollback-slice17-ecosystem.sql`, `rollback-slice17-redeem-rpc.sql`, `rollback-slice3-roles.sql`, `rollback-slice4-ehr-documents.sql`, `rollback-slice6-pharmacy.sql`, `rollback-slice7-lab.sql`, `rollback-slice8-revenue.sql`, `rollback-slice9-telemedicine.sql`, `rollback-track3-t31.sql`, `rollback-track3-t32.sql`, `rollback-track3-t34.sql`, `rollback-track3-t35.sql`, `rollback-track3-t36.sql`

---

## 4. `FORCE ROW LEVEL SECURITY` Tables (`96` Live Catalog-Verified on `himss2-dev`)

`AbdmConsentRecord`, `ActiveMedication`, `Admission`, `AiDraftReview`, `AmbulanceDispatch`, `AmbulanceUnit`, `Appointment`, `AssistanceApplication`, `AuditExport`, `AuditLog`, `Bed`, `Bill`, `BillItem`, `BloodUnit`, `BreakGlassRequest`, `CareConsent`, `CarePlan`, `CarePlanItem`, `CarePlanReview`, `CareReferral`, `CareService`, `CashDrawerShift`, `ClinicalAlert`, `ClinicalAlertEvent`, `ClinicalIncident`, `Consultation`, `ConsultationAmendment`, `DataPrincipalRequest`, `Department`, `DietaryAssessment`, `Discharge`, `Doctor`, `EmergencyTransfer`, `Facility`, `FacilityMembership`, `FieldDraftSubmission`, `FollowUpReminder`, `GoodsReceipt`, `GroupSession`, `GroupSessionAttendee`, `IcuFlowsheetEntry`, `ImmunizationRecord`, `InsuranceClaim`, `IntegrationOutboxEvent`, `KioskDevice`, `LabOrder`, `LabResult`, `LabTestCatalog`, `MedicationCatalog`, `MedicationReconciliation`, `MentalHealthAccessGrant`, `MentalHealthNote`, `MfaChallenge`, `NotifiableDiseaseCase`, `NotificationConsent`, `NotificationDelivery`, `OrganReferralLog`, `Organization`, `OtBooking`, `OtpChallenge`, `PasswordResetToken`, `Patient`, `PatientAllergy`, `PatientCondition`, `PatientDocument`, `PatientMergeLog`, `PatientReportedOutcome`, `PatientVital`, `Payment`, `PharmacyBatch`, `PharmacyDispense`, `PhysioYogaAssessment`, `PractitionerCredential`, `PrescriptionItem`, `PriorityPolicy`, `PurchaseOrder`, `QueueEvent`, `QueueSession`, `QueueToken`, `Resource`, `Room`, `RuralClinicReferral`, `ScheduleException`, `ScheduleTemplate`, `SharedHealthRecordGrant`, `SlotInstance`, `TariffItem`, `TeleconsultSession`, `TreatmentCostEstimate`, `User`, `UserMfaFactor`, `UserMfaRecoveryCode`, `VoluntaryBloodDonor`, `WaitlistEntry`, `Ward`, `WellnessAssessment`

**Intentionally Non-RLS System Tables (`3`) — Live Role Privilege Matrix (`himss2-dev`):**

| Table | Why Excluded from RLS | `hims_app` Grants | `hims_audit_reader` | `PUBLIC` |
| :--- | :--- | :--- | :---: | :---: |
| `AuditChainState` | Singleton chain-head row updated exclusively inside `SECURITY DEFINER` triggers `audit_log_seal_chain` / `audit_log_purge_sync` | **NONE** (`S=F, I=F, U=F, D=F`) | `S=F` | `S=F` |
| `_prisma_migrations` | Prisma Migrate ledger managed strictly by owner role | **NONE** (`S=F, I=F, U=F, D=F`) | `S=F` | `S=F` |
| `LoginAttempt` | Pre-auth IP/email rate-limiter bucket (zero PHI / zero clinical tenant rows) | `S=T, I=T, U=T, D=T` *(intentional bucket clear on login success; flagged for VAPT check)* | `S=F` | `S=F` |

**`SECURITY DEFINER` Audit (Live `himss2-dev` `pg_proc WHERE prosecdef` — `32` Functions):**
- **`32 / 32`** pin `search_path=public, pg_temp` (`0` unpinned — prevents search-path hijacking).
- **`32 / 32`** revoke `EXECUTE` from `PUBLIC` and `hims_audit_reader` (`public_exec=false`, `reader_exec=false`).
- **`2 / 32`** trigger functions (`audit_log_seal_chain`, `audit_log_purge_sync`) revoke `EXECUTE` from `hims_app` (`app_exec=false`).
- **`30 / 32`** narrow RPCs grant `EXECUTE` strictly to `hims_app` (auth/MFA/reset, per-year sequence allocation, facility/kiosk/queue/share-grant resolution, cross-facility/org membership guards).

**Connection-Pooling Tenant Safety (`src/lib/prisma.ts`):**
- `withTenantTransaction` and `withMentalHealthTransaction` apply all tenant/doctor GUCs exclusively via `set_config(..., is_local = true)` inside `prisma.$transaction`. Under PgBouncer transaction pooling, PostgreSQL resets transaction-local GUCs on `COMMIT`/`ROLLBACK`, preventing cross-request tenant leakage.
- Real PostgreSQL 18 cross-tenant/cross-role tests: `tenant-rls.pg.test.ts`, `hic-mental-health-rls.pg.test.ts`, `slice3-privacy-officer-rls.pg.test.ts`, `slice4-ehr-documents-rls.pg.test.ts`, `phase17-1-hardening.pg.test.ts`, `slice17-shared-record-redeem.pg.test.ts`, and `privilege-separation.pg.test.ts`.

> **Runtime Role Separation:** `hims_app` is strictly `NOBYPASSRLS` / `NOSUPERUSER`. `hims_audit_reader` holds `SELECT` strictly on `AuditLog` and `AuditExport`. Narrow `SECURITY DEFINER` RPC `resolve_shared_record_grant_by_hash(text)` grants `EXECUTE` strictly to `hims_app` (zero to `PUBLIC` / `hims_audit_reader`).

---

## 5. Services (`40`), Pages (`57`) & RBAC Permissions (`74`)

**Domain Services (`src/services/`):**  
`affordability-service.ts`, `ai-assist-service.ts`, `appointment-service.ts`, `billing-service.ts`, `clinical-safety-service.ts`, `consultation-service.ts`, `continuity-safety-service.ts`, `dashboard-service.ts`, `discharge-service.ts`, `doctor-service.ts`, `ehr-document-service.ts`, `emergency-ops-service.ts`, `extended-clinical-service.ts`, `governance-sync-service.ts`, `hic-clinical-service.ts`, `hic-service.ts`, `hospital-ops-service.ts`, `lab-service.ts`, `mental-health-service.ts`, `mfa-service.ts`, `notification-consent-service.ts`, `operations-intelligence-service.ts`, `otp-service.ts`, `password-reset-service.ts`, `patient-access-service.ts`, `patient-journey-service.ts`, `patient-service.ts`, `pharmacy-service.ts`, `print-service.ts`, `progression-service.ts`, `queue-service.ts`, `revenue-masters-service.ts`, `safety-summary-service.ts`, `scheduling-service.ts`, `shared-record-redeem-service.ts`, `slice17-ecosystem-service.ts`, `telemedicine-service.ts`, `user-service.ts`, `waitlist-service.ts`, `ward-admission-service.ts`

**Dashboard Pages (`39`):**  
`/admissions`, `/affordability`, `/ai-studio`, `/appointments`, `/audit-logs`, `/billing/[id]`, `/billing/masters`, `/billing`, `/clinical/extended`, `/consultations`, `/continuity`, `/dashboard`, `/discharges`, `/doctors`, `/ecosystem`, `/field-drafts`, `/follow-ups`, `/hic/mental-health`, `/hic/nutrition`, `/hic`, `/hic/reviews`, `/hic/wellness`, `/lab`, `/operations/observability`, `/operations`, `/patients/[id]`, `/patients`, `/pharmacy`, `/portal`, `/privacy-requests`, `/queue`, `/reports`, `/scheduling`, `/settings/abdm`, `/settings/security`, `/telemedicine`, `/users`, `/waitlist`, `/wards`

**Auth Pages (`3`):** `/forgot-password`, `/login`, `/reset-password`  
**Print Specimen Pages (`5`):** `/print/bills/[id]`, `/print/consents/[id]`, `/print/consultations/[id]`, `/print/discharges/[id]`, `/print/lab/[id]`  
**Public / Transparency / Utility Pages (`10`):** `/book`, `/display/[facilityCode]`, `/kiosk`, `/known-limitations`, `/legal`, `/`, `/queue/[code]`, `/security`, `/shared-record`, `/transparency`

**`UserRole` (`8`):** `ADMIN`, `RECEPTION`, `DOCTOR`, `NURSE`, `PHARMACIST`, `LAB_TECH`, `BILLING_CLERK`, `PRIVACY_OFFICER`  
**Permission Keys (`74`, `src/lib/rbac.ts`):**  
`dashboard:read`, `users:manage`, `doctors:read`, `doctors:manage`, `patients:read`, `patients:write`, `patients:merge`, `allergies:write`, `vitals:write`, `appointments:read`, `appointments:write`, `appointments:status_own`, `schedules:read`, `schedules:manage`, `kiosks:manage`, `queue:read`, `queue:operate`, `queue:escalate`, `consultations:read`, `consultations:write`, `consultations:amend`, `waitlist:manage`, `wards:read`, `wards:manage`, `beds:status_manage`, `admissions:read`, `admissions:write`, `billing:read`, `billing:write`, `payments:record`, `payments:refund`, `discharge:process`, `discharge:override_dues`, `reports:read`, `audit:read`, `hic:read`, `hic:credentials_manage`, `hic:referrals_manage`, `hic:consent_write`, `hic:plans_write`, `hic:plans_review`, `hic:group_manage`, `hic:mental_health_read`, `hic:mental_health_write`, `hic:mh_grant_manage`, `hic:fhir_export`, `ehr:conditions_write`, `documents:read`, `documents:write`, `pharmacy:read`, `pharmacy:manage`, `pharmacy:dispense`, `lab:read`, `lab:order`, `lab:manage`, `lab:critical_ack`, `clinical:icu_write`, `surveillance:manage`, `field_drafts:write`, `dpdp:requests_manage`, `outbox:manage`, `ai:clinical_assist`, `ai:ops_assist`, `followups:manage`, `abdm:consent_manage`, `clinical:alerts_manage`, `continuity:manage`, `affordability:manage`, `emergency:transfer_manage`, `rural:referrals_manage`, `incidents:report`, `incidents:read`, `sharing:manage`, `coordination:registry_manage`

> Full `259 × 8` handler-by-role parity is enforced continuously in `tests/integration/authz-matrix.test.ts`. Full `182`-route / `254`-operation OpenAPI 3.1 contract lives in [openapi.yaml](openapi.yaml) and `src/lib/openapi-spec.ts`, guarded by `tests/unit/openapi-spec.test.ts`.

---

## 6. Automated Test Inventory & CI Evidence

- **CI Run on `main` @ `5110c77`:** [Run `51855942261`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51855942261) — `verify` **success** (`1m 47s`, `77/77` Vitest / **`336/336`** tests) · `pg-verify` **success** (`2m 43s`, `32/32 + 2/2` = **`34` PG 18 suites / `140` tests**) · `browser-verify` **success** (`2m 18s`) · `onprem-docker-verify` **success** (`2m 42s`) · `tauri-rust-verify` **success** (`1m 43s`) · `pg-staging` skipped · `release` **REJECTED** (`production` stays frozen).
- **Test-Count Reconciliation (`335` → `336`):** PR `#15` (`675acdc`) executed `77/77` files / `335/335` Vitest tests. PR `#16` (`771c98e` → `5110c77`) added `+1` test in `tests/unit/openapi-spec.test.ts` (`"keeps static docs/openapi.yaml synced with buildOpenApiSpec() (182 paths, zero stale title)"`), bringing the exact count at `5110c77` to **`336/336`**. *(Note: `README.md` badge written inside `771c98e` still prints `335` from the pre-PR-`#16` run — flagged for the next README refresh.)*
- **Clinical Completeness Caveat:** `HospitalOS — DEMO` is **NOT** a complete clinical operating system — closed-loop bedside nursing / eMAR is **not implemented**, and `0/16` clinical workflows are validated by practicing clinicians.
- **Unit Tests (`70`):** `accessibility.test.ts`, `api-response-alerts.test.ts`, `audit-allowlist.test.ts`, `audit-export-decoupling.test.ts`, `audit-export-service.test.ts`, `audit-export.test.ts`, `auth-cookies.test.ts`, `auth-validators.test.ts`, `barcode-code39.test.ts`, `batch-e1-regressions.test.ts`, `batch-e2-regressions.test.ts`, `batch-e3b.test.ts`, `batch-e3c.test.ts`, `clinical-safety.test.ts`, `db-safety.test.ts`, `document-integrity.test.ts`, `e3a1-isolation-demo.test.ts`, `fhir-mapper.test.ts`, `gate3-dto-pagination.test.ts`, `gate3-frontend-client.test.ts`, `hic-capabilities.test.ts`, `hic-safety.test.ts`, `middleware-trace-safety.test.ts`, `money-property.test.ts`, `money-uhid.test.ts`, `offline-draft-vault.test.ts`, `openapi-spec.test.ts`, `patient-access-i18n.test.ts`, `patient-access.test.ts`, `payment-idempotency.test.ts`, `payment-timeout-recovery.test.ts`, `perf-metrics.test.ts`, `phase17-3a-transactional.test.ts`, `phase17-3b-audit-v2.test.ts`, `phase17-3d-auth-providers.test.ts`, `prisma-factory.test.ts`, `pwa-offline-safety.test.ts`, `queue-policy.test.ts`, `rate-limit.test.ts`, `rbac-ist.test.ts`, `reality-first.test.ts`, `scheduling.test.ts`, `service-auth.test.ts`, `session-revocation.test.ts`, `shared-record-redeem.test.ts`, `slice10-ops-fhir.test.ts`, `slice15-ai-progression.test.ts`, `slice16a-hardening.test.ts`, `slice16a-safety-continuity.test.ts`, `slice16b-affordability.test.ts`, `slice16b-emergency-ops.test.ts`, `slice17-ecosystem.test.ts`, `slice2-print-documents.test.ts`, `slice3-rbac-roles.test.ts`, `slice4-ehr-documents.test.ts`, `slice5-intelligence.test.ts`, `slice6-pharmacy.test.ts`, `slice7-lab.test.ts`, `slice8-revenue-masters.test.ts`, `slice9-telemed-i18n.test.ts`, `slices11-14.test.ts`, `tenant.test.ts`, `timezone.test.ts`, `track3-6-regressions.test.ts`, `track3-facility-fetch.test.ts`, `track3-p3-regressions.test.ts`, `track3-password-reset.test.ts`, `track3-streaming-verifier.test.ts`, `track3-totp.test.ts`, `validators.test.ts`
- **Integration Tests (`7`):** `authz-matrix.test.ts`, `concurrency-locks.test.ts`, `doctor-isolation.test.ts`, `hic-authz.test.ts`, `notifications-consent-route.test.ts`, `security-routes.test.ts`, `workflow-rbac.test.ts`
- **Real PostgreSQL 18 Tests (`34`):** `audit-export.pg.test.ts`, `batch-e1-regressions.pg.test.ts`, `batch-e2-regressions.pg.test.ts`, `batch-e3b.pg.test.ts`, `batch1-correctness.pg.test.ts`, `e1-remediation.pg.test.ts`, `e3a1-invariants.pg.test.ts`, `gate2-concurrency.pg.test.ts`, `gate3-dto-pagination.pg.test.ts`, `hic-mental-health-rls.pg.test.ts`, `increment2.pg.test.ts`, `payment-idempotency.pg.test.ts`, `phase17-1-hardening.pg.test.ts`, `phase17-2-audit.pg.test.ts`, `phase17-3a-transactions.pg.test.ts`, `phase17-3b-audit-v2.pg.test.ts`, `phase17-3c-identity-auth.pg.test.ts`, `phase17-3d-otp-consent.pg.test.ts`, `privilege-separation.pg.test.ts`, `slice-a-scheduling.pg.test.ts`, `slice-b-queue.pg.test.ts`, `slice-d-patient-access.pg.test.ts`, `slice-e-clinical-safety.pg.test.ts`, `slice16a-hardening.pg.test.ts`, `slice16b-affordability.pg.test.ts`, `slice16b-emergency-ops.pg.test.ts`, `slice17-ecosystem.pg.test.ts`, `slice17-shared-record-redeem.pg.test.ts`, `slice3-privacy-officer-rls.pg.test.ts`, `slice4-ehr-documents-rls.pg.test.ts`, `tenant-rls.pg.test.ts`, `track3-6-auth-mfa.pg.test.ts`, `track3-mfa.pg.test.ts`, `track3-password-reset.pg.test.ts`
- **Playwright E2E Scripts (`4`):** `verify_browser_e2e.py`, `verify_hindi_responsive.py`, `verify_slices6_17_ui.py`, `verify_track3_ui.py`

---

## 7. Reconciliation of 12 Innovation Pillars & 5 Breakthroughs (Explicit 6-Bucket Status)

> Status vocabulary: **Implemented & tested** · **Implemented, clinically unvalidated** · **Partially implemented** · **Not implemented** · **External integration pending** · **Human/legal/security gate pending**.

| Pillar / Breakthrough | Primary Status Buckets | Source Evidence (`5110c77`) | Exact Gap / Gate |
| :--- | :--- | :--- | :--- |
| **1. Clinical Safety Engine** | Implemented, clinically unvalidated · External integration pending · Human/legal/security gate pending | `PatientAllergy`, `PatientVital`, `ClinicalAlert`, `ClinicalAlertEvent`, `MedicationReconciliation`, `clinical-safety-service.ts`, `continuity-safety-service.ts` | Licensed DDI/dose-range DB; CDSCO MDSW (`RB-03`); `CH-02/06/07` sign-off (`RB-01`) |
| **2. Digital Nursing & eMAR** | **Not implemented** (only `NURSE` role + `IcuFlowsheetEntry`) | `IcuFlowsheetEntry` only; see [EMAR_CANDIDATE_SPEC_PRE_M53.md](clinical/EMAR_CANDIDATE_SPEC_PRE_M53.md) | 10-step closed-loop eMAR, dual-witness, SBAR handover, Braden/fall/wound/I&O (Migration `#53+`, gated on M3; `#52` is TASK 002) |
| **3. Pharmacy & Supply Chain** | Implemented, clinically unvalidated · Partially implemented | `MedicationCatalog`, `PharmacyBatch`, `PurchaseOrder`, `GoodsReceipt`, `PharmacyDispense`, `pharmacy-service.ts`, `affordability-service.ts` | Inter-facility `StockTransfer`, Schedule H1/X dual-sign, barcode scan dispense, partner network |
| **4. Full LIS / Lab** | Implemented, clinically unvalidated · Partially implemented · External integration pending | `LabTestCatalog`, `LabOrder`, `LabResult`, `lab-service.ts`, `src/lib/barcode-code39.ts`, `/print/lab/[id]` | Sample rejection/recollection, critical-result SLA escalation queue, trend charts, analyzer HL7/ASTM |
| **5. AI Documentation Copilot** | Implemented, clinically unvalidated · Partially implemented · Human/legal/security gate pending | `AiDraftReview`, `ai-assist-service.ts`, `/ai-studio` (air-gapped Ollama only) | Hindi/English local Whisper voice dictation; CDSCO MDSW review (`RB-03`) |
| **6. ABDM & FHIR R4** | Partially implemented · External integration pending | `AbdmConsentRecord`, `src/lib/fhir-mapper.ts`, `/api/interoperability/fhir/patient/[id]`, `/settings/abdm` | Live NHA ABDM M1–M3 cert (`RB-07`), licensed SNOMED CT / LOINC, external record import |
| **7. Smart Hospital Ops** | Implemented, clinically unvalidated · Partially implemented | `operations-intelligence-service.ts`, `emergency-ops-service.ts`, `/operations` | Real hospital baselines, equipment maintenance tracking, shift rostering |
| **8. Telemedicine & RPM** | Partially implemented · External integration pending | `TeleconsultSession`, `PatientReportedOutcome`, `telemedicine-service.ts` | Hosted TURN/SFU video, RMP identity verification, continuous device RPM |
| **9. Revenue, Insurance & PM-JAY** | Implemented & tested (core ledger) · External integration pending · Human/legal/security gate pending | `Bill`, `Payment`, `TariffItem`, `InsuranceClaim`, `CashDrawerShift`, `TreatmentCostEstimate`, `AssistanceApplication` | Live payment gateway, GSTIN/e-invoice, live PM-JAY / TPA EDI (`RB-07`) |
| **10. Patient & Family Companion** | Partially implemented · Human/legal/security gate pending | 5-lang `/book`, `/kiosk`, `/queue/[code]`, `/display/[facilityCode]`, `/portal`, `SharedHealthRecordGrant`, `/shared-record` | Full patient login portal, grievance ticketing UI, voice nav, native-speaker review |
| **11. Emergency & Disaster** | Partially implemented · External integration pending · Human/legal/security gate pending | `AmbulanceUnit`, `AmbulanceDispatch`, `EmergencyTransfer`, `BloodUnit`, `VoluntaryBloodDonor`, `OrganReferralLog` | ED ESI color-coded triage queue, mass-casualty tracking, THOTA 1994 counsel review (`RB-04`) |
| **12. Population Health** | Partially implemented · Human/legal/security gate pending | `PatientCondition`, `ImmunizationRecord`, `NotifiableDiseaseCase`, `FollowUpReminder`, `PatientReportedOutcome` | Dedicated NCD registries (Diabetes/HTN recall boards), readmission analytics |
| **B1. Universal Health Timeline** | Implemented, clinically unvalidated (single-hospital) | `patient-journey-service.ts`, `/api/patients/[id]/journey`, `Patient360Panel`, `PatientJourneyPanel` | Cross-hospital imported record provenance (live ABDM HIU) |
| **B2. Hospital Resource Exchange** | **Not implemented** | None (only point-to-point `EmergencyTransfer`) | Zero-PHI opt-in bed / blood-group / specialist availability exchange |
| **B3. AI Ops Agent** | Implemented, clinically unvalidated (deterministic router) | `/api/ai/ops-query` (SQL-free allow-listed router) + Action Board | Optional multi-step LAN LLM agent |
| **B4. Clinical Knowledge Engine** | **Not implemented** | Starter ICD/LOINC/INN lookup only | Versioned, source-cited institutional protocol library |
| **B5. Low-Connectivity India** | Partially implemented · Human/legal/security gate pending | Zero-PHI shell PWA, ciphertext-only IndexedDB vault (`src/lib/offline-draft-vault.ts`), 5-lang UI, Tauri 2 thin client | Signed Windows/macOS installers (`RB-09`), voice nav, full offline conflict engine |

---

## 8. Before / After Documentation Discrepancies Corrected (M1 / PR `#17`)

| File | Before M1 | After M1 (`main` @ `5110c77`) |
| :--- | :--- | :--- |
| `KNOWN_LIMITATIONS.md` | Cited `himss2-dev` at `43` migrations; stale date `2026-12-24` | Synced to `51` migrations, `96` `FORCE RLS`, `v1.0.11`, IndexedDB ciphertext-only vault, active Option D freeze |
| `RELEASE_READINESS.md` | Cited `REALITY FIRST v1.0.8` and `RB-10` `#17`–`#50` | Synced to `v1.0.11`, `5110c77`, `RB-10` `#17`–`#51`, Option D freeze & gated eMAR spec |
| `docs/PRD.md` | No banner indicating historical MVP scope (misled external reviewers) | Historical MVP Baseline Banner pointing to `5110c77`, matrix & audit docs (original text preserved) |
| `docs/clinical/CLINICAL_HAZARD_REGISTER.md` | `CH-07` stated *"zero LLM/CDS endpoints in src/"* | Reconciled with `5110c77` air-gapped `/ai-studio`, starter DDI, NEWS2-inspired EWS (still `UNVALIDATED`) |
| `docs/clinical/CLINICAL_WORKFLOW_COVERAGE_MATRIX.md` | Did not exist | Created (`16` clinical workflows × `8` columns, `0/16` clinically validated) |
| `docs/clinical/EMAR_CANDIDATE_SPEC_PRE_M53.md` | Did not exist | Created (`PROPOSED / GATED` 10-step eMAR spec for Migration `#53+` + `CH-18`–`CH-22` + M3 exit criteria; `#52` reserved for TASK 002) |
| `docs/CURRENT_STATE_AUDIT.md` | Did not exist | Created (Git-derived vs live `himss2-dev` provenance + RLS/RPC/pooling security verification) |
| `docs/HOSPITALOS_3_0_PRODUCT_ROADMAP.md` | Did not exist | Created (controlling 8-section roadmap w/ 6-question innovation filter & Migration `#53+` clinical eMAR gate; `#52` = TASK 002) |

---

## 9. Preserved Unresolved Blockers & Remaining Unknowns

- **Clinical Hazards:** `CH-01`–`CH-17` remain **`UNVALIDATED`** ([CLINICAL_HAZARD_REGISTER.md](clinical/CLINICAL_HAZARD_REGISTER.md)). Candidate `CH-18`–`CH-22` proposed only.
- **Release Blockers:** `RB-01`–`RB-10` remain **open** ([RELEASE_READINESS.md](../RELEASE_READINESS.md)), including `RB-05` placeholder contact `configure-before-public-launch@example.invalid`.
- **External Dependencies (Zero Live Calls in Demo):** Neon offers **no India region**; live SMS/WhatsApp/email/payments/GSTIN/PM-JAY/ABDM/TURN-SFU/WORM-SIEM/KMS/code-signing remain inactive or pending buyer funding.
- **Remaining Unknowns Requiring Human Verification:**
  1. Whether real-hospital CDSCO MDSW (July 2026) classification applies to `/ai-studio`, starter DDI, or NEWS2-inspired EWS.
  2. DPDP Rules 2025, MHCA 2017, and THOTA 1994 applicability under a specific hospital deployment contract.
  3. Native-speaker & practicing-clinician accuracy of draft `HI`/`MR`/`BN`/`TA` patient-access translations.
  4. Live Preview end-to-end human walkthroughs on `himss2-dev` (`51` migrations) with practicing clinicians.

---

## 10. Reproduce This Inventory Independently

```bash
git checkout 5110c778753ebadbe982eab94787a12aa214a53b
# Count Prisma models & enums
grep -c '^model ' prisma/schema.prisma   # 98
grep -c '^enum ' prisma/schema.prisma    # 87
# Count migrations, services, routes, tests
ls -1d prisma/migrations/*/ | wc -l      # 51
ls -1 src/services/*.ts | wc -l          # 40
find src/app/api -name route.ts | wc -l  # 183
find src/app -name page.tsx | wc -l      # 57
find tests/unit -name '*.test.ts' | wc -l        # 70
find tests/integration -name '*.test.ts' | wc -l # 7
find tests/pg -name '*.pg.test.ts' | wc -l       # 34
find tests/e2e -name '*.py' | wc -l              # 4
# Live PG 18 catalog verification (run ONLY against isolated himss2-dev or CI postgres:18 — never prod)
SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relforcerowsecurity; -- 96
SELECT c.relname, has_table_privilege('hims_app', c.oid, 'SELECT'), has_table_privilege('hims_audit_reader', c.oid, 'SELECT'), has_table_privilege('public', c.oid, 'SELECT') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relforcerowsecurity ORDER BY 1; -- 3 system tables
SELECT count(*)::int AS secdef, count(*) FILTER (WHERE 'search_path=public, pg_temp' = ANY(p.proconfig))::int AS pinned, count(*) FILTER (WHERE has_function_privilege('public', p.oid, 'EXECUTE'))::int AS pub_exec, count(*) FILTER (WHERE has_function_privilege('hims_audit_reader', p.oid, 'EXECUTE'))::int AS reader_exec FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prosecdef; -- 32, 32, 0, 0
# Verify OpenAPI 3.1 + YAML + RBAC matrix + Reality First invariants
npx vitest run tests/unit/openapi-spec.test.ts tests/unit/reality-first.test.ts tests/integration/authz-matrix.test.ts
```
