# HospitalOS (HIMSS 3.0 Blueprint) — Actual Repository Architecture

This document maps the HIMSS 3.0 blueprint directly onto the **existing modular monolith** layout without speculative directory rewrites.

## 1. Layer Mapping

| Blueprint Layer | Actual Repo Location | Responsibilities |
| :--- | :--- | :--- |
| **Presentation** | `src/app/(dashboard)/**`, `src/app/(auth)/**`, `src/app/book`, `src/app/kiosk`, `src/app/queue/[code]`, `src/app/display/[facilityCode]`, `src/components/**` | Next.js `16.5.1` App Router UI, Tailwind CSS `4`, strict-CSP CSS watermarks (`src/styles/demo-watermark.css`), 5-language staff nav (`EN`/`HI`/`MR`/`BN`/`TA`) |
| **Edge / Request Guard** | `src/proxy.ts`, `src/lib/facility-fetch.ts` | Session cookie validation on protected prefixes, `X-Expected-Facility-Id` cross-tab mutation guard, `X-Prototype-Mode` header |
| **API Layer** | `src/app/api/**/route.ts` | Thin handlers: `requirePermission` / `requireAuth` / `requireKioskDevice` / `verifyCronAuthorization` → `readJsonBody` → Zod `.strict()` → service call → uniform error mapping |
| **Domain Services** | `src/services/*.ts` | Transactional business logic via `withTenantTransaction` / `withTenantRead`, deterministic lock ordering, `assertDoctorPatientCareRelationship`, `AuditLog` writes |
| **Pure Engines / Safety** | `src/lib/*.ts`, `src/lib/ai/*.ts`, `src/lib/reality/*.ts` | Zero-side-effect rules: integer-paise money, allergy/vital/food checks, NEWS2-inspired EWS, starter DDI, de-ID + MHCA exclusion, EWMA forecasting, FHIR R4 mapper, Ed25519 audit verification |
| **Validators** | `src/validators/*.ts` | Strict Zod `4` schemas rejecting unknown fields |
| **Persistence & RLS** | `prisma/schema.prisma`, `prisma/migrations/**`, `prisma/sql/privilege-separation.sql`, `prisma/sql/rollback-*.sql` | PostgreSQL `18`, `ENABLE+FORCE RLS`, `hims_app` (`NOBYPASSRLS`), `hims_audit_reader` (`AuditLog`/`AuditExport` only), SHA-256 hash-chained append-only audit trail |

## 2. Non-Negotiable Security & Clinical Invariants
1. **Tenant Isolation:** Every tenant-owned table carries non-null `organizationId` and `facilityId`, `ENABLE+FORCE ROW LEVEL SECURITY`, and fail-closed policies reading `app.current_org_id` / `app.current_facility_id`.
2. **Confidentiality (`MHCA 2017`):** `MentalHealthNote` is excluded from `PatientJourney`, `ClinicalAlert`, `PatientReportedOutcome`, `FHIR R4`, `AbdmConsentRecord` (DB `CHECK mentalHealthExcluded = true`), and all AI engines (`AI_MHCA_EXCLUSION`).
3. **Role Least Privilege (`8` DB roles):** `PRIVACY_OFFICER` has zero standing clinical, patient-chart, billing, or AI-clinical permissions. `DOCTOR` endpoints enforce care-relationship checks.
4. **Zero Autonomous Clinical Actions:** AI engines generate drafts/scores only; public cloud LLM APIs are hard-blocked; human clinician review (`>=5`-char note) is enforced at DB level for `AiDraftReview` and `ClinicalAlert`.
5. **Zero External Leakage in Demo Mode:** `isDemoExternalDispatchBlocked()` routes SMS/WhatsApp/email/outbox/S3 calls to `DEMO_NOOP` or HTTP `503` on demo/preview hosts.
6. **Zero Fake Integrations:** Informational scheme checks, local consent records, and offline-capable drafts clearly disclose prototype status through `REALITY FIRST`.
