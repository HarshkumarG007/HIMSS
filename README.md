# HIMSS Portal — Hospital Information & Management System

**A full-stack, transaction-safe clinical operations platform built with Next.js 16, TypeScript, Prisma 7 (`@prisma/adapter-pg`), and PostgreSQL — engineering database-enforced invariants across the complete patient journey from registration to discharge.**

[![Live App](https://img.shields.io/badge/Live_Demo-himss--portal.vercel.app-0F766E?style=flat-square)](https://himss-portal.vercel.app)
[![Main CI](https://img.shields.io/badge/main_CI-5%2F5_Green_(98285f9)-15803D?style=flat-square)](https://github.com/HarshkumarG007/HIMSS/actions/runs/51933611837)
[![Tests](https://img.shields.io/badge/Tests-83_Vitest_(361)_%2B_35_PG_Suites-15803D?style=flat-square)](#13-testing-evidence--qa-matrix)
[![Next.js](https://img.shields.io/badge/Next.js-16.5.1-111827?style=flat-square)](next.config.ts)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18.7_Neon_%C2%B7_Prisma_7.10-2563EB?style=flat-square)](prisma/schema.prisma)
[![License: MIT](https://img.shields.io/badge/License-MIT-475569?style=flat-square)](LICENSE)

**Live App:** [himss-portal.vercel.app](https://himss-portal.vercel.app) · **Repo:** [HarshkumarG007/HIMSS](https://github.com/HarshkumarG007/HIMSS) · **Current Audit:** [CURRENT_STATE_AUDIT.md](docs/CURRENT_STATE_AUDIT.md) · **Pitch Kit:** [INVESTOR_PITCH_KIT.md](docs/pitch/INVESTOR_PITCH_KIT.md) · **Verification Log:** [docs/VERIFICATION.md](docs/VERIFICATION.md) · **Walkthrough:** [docs/submission.md](docs/submission.md) · **API Docs:** [docs/api.md](docs/api.md) / [OpenAPI 3.1](docs/openapi.yaml) · **Release & Evidence:** [Recovery Plan](docs/operations/BATCH_E3_RELEASE_RECOVERY_PLAN.md) · [Evidence Index](docs/operations/evidence/README.md) · [Clinical Hazards](docs/clinical/CLINICAL_HAZARD_REGISTER.md) · [Audits (`01`–`19`)](docs/audit/19_TASK002_1_SECURITY_REMEDIATION_AND_REAUDIT.md)

**Author:** **Harsh Kumar Gupta** — [Portfolio (`HARSH-LAB`)](https://harsh-lab-one.vercel.app/) · [LinkedIn](https://www.linkedin.com/in/harshkumarg/) · [GitHub](https://github.com/HarshkumarG007) · [Credly](https://www.credly.com/users/harshkumarg)

> **Branding & Release-Hold Notice (`REALITY FIRST v1.0.11`):** Public UI displays neutral **`HospitalOS — DEMO`** branding (independent prototype, **not affiliated with, endorsed by, or certified by HIMSS®** or any accreditation body — `RB-08`). All accounts (`@hims.demo`), clinical notes, prescriptions, and financial records are **strictly synthetic demonstration data** on free-tier infrastructure (`₹0` policy until a real hospital signs a pilot). **Real-patient production verdict is `FAIL` / `HARD RELEASE HOLD`** — this platform is **not** clinically, legally, or regulatorily certified (`DPDP Act 2023`, `CERT-In`, `ABDM`, `HIPAA`, `CDSCO`, `MHCA 2017`, `THOTA 1994`), clinical hazards `CH-01`–`CH-17` (+ proposed eMAR `CH-18`–`CH-22`) remain **`UNVALIDATED`**, `RB-01`–`RB-10` remain open (incl. placeholder contact `configure-before-public-launch@example.invalid`), eMAR Migration `#53+` is **unauthorized**, and **Neon offers no India region** (real Indian PHI requires standard PG `18` in `ap-south-1` / Mumbai or hospital on-prem). Never enter real PHI/SPDI or use for clinical decisions.

> **Version Map (`2026-12-26`):** **`release/production` (`v0.1.0-rc.1` @ `06c03ca` / live `ec251d4`)** (`16` migrations, `47` handlers, `196` tests; Neon `production` untouched at `16`) · **`main` (`98285f9`, after `v0.8.1-owner-cli-and-approval-ui` @ `f8a38c1`, CI [`51933611837`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51933611837) `5/5` verify jobs green; `2` branches; `himss2-dev` at `52` migrations with `17/17` feature flags `false`):** `52` migrations (`#1`–`#52`), `106` Prisma models, `91` enums, `102` `ENABLE+FORCE RLS` tables, `173` `CHECK` constraints, `51` pinned DB functions, `32` custom triggers, `200` API `route.ts` files (`199` non-catchall / `271` HTTP handlers, `276` authz matrix pairs × `8` roles, `17` `/api/platform/*` routes), `41` domain services, `59` pages (incl. isolated `PLATFORM_OWNER`-only `/platform-admin` & `/platform-admin/showcase`), `38` runtime-gated hospital route files (`10` safety-critical exemptions), `5`-language public patient access (`EN`/`HI`/`MR`/`BN`/`TA`), SHA-256 export integrity headers, ciphertext-only IndexedDB field draft vault w/ capped exponential backoff & sync health, `ISO/IEC 16388 Code 39` SVG lab barcode, **`83/83` Vitest (`361/361` tests) + `35` real PG 18 suites + Playwright E2E + Docker smoke + `cargo test --locked`**, `REALITY FIRST v1.0.11`. See [RELEASE_READINESS.md](RELEASE_READINESS.md) and [CURRENT_STATE_AUDIT.md](docs/CURRENT_STATE_AUDIT.md). *(Note: Detailed diagrams and walkthroughs in Sections 5–16 below preserve the original `v0.1.0-rc.1` baseline reference; consult `docs/CURRENT_STATE_AUDIT.md` for the live `main` inventory.)*

---

## Navigation

- [1. Executive Overview & At a Glance](#1-executive-overview--at-a-glance)
- [2. Problem Statement & Core Modules](#2-problem-statement--core-modules)
- [3. Screenshots & Product Preview](#3-screenshots--product-preview)
- [4. End-to-End Patient Journey](#4-end-to-end-patient-journey)
- [5. System Architecture](#5-system-architecture)
- [6. Database Design & Structural Invariants](#6-database-design--structural-invariants)
- [7. Authentication, Authorization & Security Engineering](#7-authentication-authorization--security-engineering)
- [8. Transaction Safety & Concurrency Engineering](#8-transaction-safety--concurrency-engineering)
- [9. Financial Integrity Model](#9-financial-integrity-model)
- [10. Performance, Query Plans & Complexity Analysis](#10-performance-query-plans--complexity-analysis)
- [11. Engineering Challenges & Solutions](#11-engineering-challenges--solutions)
- [12. Architectural Decision Records](#12-architectural-decision-records)
- [13. Testing Evidence & QA Matrix](#13-testing-evidence--qa-matrix)
- [14. Developer Guide: Setup, Commands & Troubleshooting](#14-developer-guide-setup-commands--troubleshooting)
- [15. CI/CD, Deployment & Environments](#15-cicd-deployment--environments)
- [16. Repository Structure & Documentation Map](#16-repository-structure--documentation-map)
- [17. Demo Walkthrough, Known Limitations & Enterprise Roadmap](#17-demo-walkthrough-known-limitations--enterprise-roadmap)
- [18. Contributing, License & Author](#18-contributing-license--author)

---

## 1. Executive Overview & At a Glance

Hospital operations break down when handoffs rely on isolated screens or optimistic frontend checks: duplicate registrations across phone formats, double-booked physician slots, colliding inpatient bed assignments, floating-point rounding drift in GST billing, unauthorized visibility into clinical notes or peer doctor patients, and premature discharges before dues settle.

**HIMSS Portal** connects the complete clinical and financial lifecycle around a single PostgreSQL spine inside a **Next.js 16 Modular Monolith** — pairing thin REST adapters (`31` route files, `47` HTTP handlers) with transactional services (`9` modules), PostgreSQL partial unique indexes, `19` SQL `CHECK` constraints, `FOR UPDATE NOWAIT` bed locks, retry-safe `Idempotency-Key` payment & refund deduplication, and an immutable hash-chained `AuditLog` trigger (`AuditChainState`). Every capability status below is verified directly against source files, test runs, staging probes (`audit-staging`), and read-only production metadata.

| Dimension               | HospitalOS — DEMO `main` @ `98285f9` (`v0.8.1+`; live `v0.1.0-rc.1` baseline untouched)                                                   | Source Reference                                                                    |
| :---------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------- |
| **Architecture**        | Next.js App Router Modular Monolith — Multi-Tenant SaaS + Isolated `PLATFORM_OWNER` Control Plane (`hims_platform` DB role)              | [src/app/](src/app) · [src/services/](src/services)                                 |
| **API Surface**         | **`200` route files / `271` non-catchall HTTP handlers** (`276` authz matrix pairs; `199` paths in `docs/openapi.yaml`)                  | [src/app/api/](src/app/api) · [docs/openapi.yaml](docs/openapi.yaml)                |
| **Security & Multi-Tenancy** | **`102` `ENABLE+FORCE RLS` tables**, `NOBYPASSRLS` `hims_app` + `hims_platform` (zero clinical grants), `51` pinned DB functions, `32` triggers, CSP nonces, `Ed25519` audit export | [prisma/sql/](prisma/sql) · [CURRENT_STATE_AUDIT.md](docs/CURRENT_STATE_AUDIT.md) |
| **Schema Integrity**    | **`52` SQL migrations** (`v0.1.0-rc.1`: `16`; `himss2-dev`: `52`), `106` Prisma models, `91` enums, `173` `CHECK` constraints, `34` rollback scripts | [prisma/migrations/](prisma/migrations) |
| **Offline & Localization** | Ciphertext-only AES-256-GCM IndexedDB field draft vault (`INTAKE_NOTE`/`VITALS_DRAFT`, exponential backoff), `5`-lang public patient access (`EN`/`HI`/`MR`/`BN`/`TA`), Tauri thin client | [src/lib/offline-draft-vault.ts](src/lib/offline-draft-vault.ts) · [src/lib/i18n/](src/lib/i18n) |
| **Verification & CI**   | **`83/83` Vitest (`361/361` tests)** + **`35` real PG 18 suites** + Playwright E2E + Docker smoke + `tauri-rust-verify` (`5/5` GREEN)     | [tests/](tests) · [.github/workflows/ci.yml](.github/workflows/ci.yml) |
| **Cloud Runtime**       | Vercel (`himss-portal`, `Hobby` non-commercial) + Neon PG `18.7` (`free_v3`, `aws-us-east-1`; **no India region on Neon**)              | [deployment-blueprint-and-cost-matrix.md](docs/operations/evidence/04-neon-siem/deployment-blueprint-and-cost-matrix.md) |

---

## 2. Problem Statement & Core Modules

HIMSS models a single Indian hospital operating in **IST (`Asia/Kolkata`)** and **INR (`₹` / integer paise)**. Active roles implemented in the MVP are **`ADMIN`**, **`RECEPTION`**, and **`DOCTOR`**; `NURSE`, `BILLING`, and `LAB` roles remain intentionally deferred post-MVP ([docs/PRD.md](docs/PRD.md)).

| Module                         | Active Roles                                                          | Core Backend Enforcement (Beyond UI State)                                                                                                                                                                           | Primary Files                                                                                                                        |
| :----------------------------- | :-------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| **Patients & UHID**            | `ADMIN`, `RECEPTION` write; `DOCTOR` care-scoped read                 | Lock-free per-year `next_uhid_seq(year)` (`HIMS-YYYY-NNNNN`, `99,999`/yr cap), canonical `+91`/`0` phone dedup check, `RECEPTION` consultation redaction (`{ redacted: true }`), `DOCTOR` scoping | [patient-service.ts](src/services/patient-service.ts) · [patients/route.ts](src/app/api/patients/route.ts) |
| **Doctors Directory**          | `ADMIN` write; all roles view                                         | Profiles linked to `User.id`, specialist fee in paise (`CONSULT_OPD`), active status filtering                                                                                                                       | [doctor-service.ts](src/services/doctor-service.ts) · [doctors/route.ts](src/app/api/doctors/route.ts)                               |
| **OPD Appointments**           | `ADMIN`, `RECEPTION` book; `DOCTOR` own queue & status                | Rejects past dates, enforces valid state machine (`BOOKED -> CONFIRMED -> CHECKED_IN -> COMPLETED / CANCELLED`), DB partial unique index blocks double-booking                                                       | [appointment-service.ts](src/services/appointment-service.ts) · [status/route.ts](src/app/api/appointments/%5Bid%5D/status/route.ts) |
| **Consultations**              | `DOCTOR` own appts; `ADMIN`                                           | Records symptoms, diagnosis, notes, advice, & `PrescriptionItem[]`; marks appointment `COMPLETED`; locks post-completion (`409 CONSULTATION_LOCKED`)                                                                 | [consultation-service.ts](src/services/consultation-service.ts) · [consultations/route.ts](src/app/api/consultations/route.ts)       |
| **Wards & Beds**               | `ADMIN` manage; `RECEPTION`, `DOCTOR` view                            | Tracks `AVAILABLE`, `OCCUPIED`, `CLEANING`, `MAINTENANCE`; blocks manual status changes to `OCCUPIED` beds (`409`); strips peer occupant identity for `DOCTOR`                                                       | [ward-admission-service.ts](src/services/ward-admission-service.ts) · [beds/[id]/route.ts](src/app/api/beds/%5Bid%5D/route.ts)       |
| **IPD Admissions**             | `ADMIN`, `RECEPTION` admit; `DOCTOR` own inpatients                   | Acquires `FOR UPDATE NOWAIT` on `Bed`, runs single compare-and-set update (`AVAILABLE -> OCCUPIED`), enforces 1 active admission/patient & bed, auto-creates primary `Bill`                                          | [ward-admission-service.ts](src/services/ward-admission-service.ts) · [admissions/route.ts](src/app/api/admissions/route.ts)         |
| **Billing & Payments**         | `ADMIN`, `RECEPTION` (`DOCTOR` `403`); `ADMIN` refunds                | `6` charge categories, `NO_CHARGE` zero-paise state, `PaymentKind` (`PAYMENT`/`REFUND`) append-only ledger (`POST /api/bills/[id]/refunds` requires `ADMIN` `payments:refund` & `>=5`-char reason), integer-paise half-up GST, `recalculateBillInTx` (`409 CREDIT_BALANCE_REQUIRES_REFUND` guard), requires non-`CASH` refs, blocks overpayment & post-discharge bill edits (`409`) | [billing-service.ts](src/services/billing-service.ts) · [refunds/route.ts](src/app/api/bills/%5Bid%5D/refunds/route.ts)            |
| **Discharge Gate**             | `ADMIN`, `RECEPTION` standard; `ADMIN` override                       | Canonical `Bill -> Admission -> Bed` locks; rejects zero-item empty bills (`409 NO_BILL_ITEMS`) and unpaid dues (`409 OUTSTANDING_DUES_BLOCKED`) unless `ADMIN` provides `>=10`-char `overrideReason`; frees `Bed -> AVAILABLE` | [discharge-service.ts](src/services/discharge-service.ts) · [discharges/route.ts](src/app/api/discharges/route.ts)                   |
| **Dashboard, Reports & Audit** | Dashboard: all (scoped); Reports: `ADMIN`/`RECEPTION`; Audit: `ADMIN` | IST day KPIs (billing cards hidden from `DOCTOR`), filterable inpatient/billing reports (`NO_CHARGE`–`PAID`), append-only `AuditLog` (`trg_audit_log_immutable`, `seq` keyset) + decoupled `AuditExport` paginated SHA-256 export (`WebCrypto` + `--require-signature`) | [dashboard-service.ts](src/services/dashboard-service.ts) · [audit-logs/export](src/app/api/audit-logs/export/route.ts)              |

---

## 3. Screenshots & Product Preview

Captured directly from live production ([himss-portal.vercel.app](https://himss-portal.vercel.app)) across the seeded synthetic showcase baseline (`Admin` / `Reception` / `Doctor` RBAC workflows, real-time `BedPickerBoard`, integer-INR ledger, and `Discharge Gate`):

| Showcase Screen                           | Route & Clinical Focus                                                                                                                    | Preview                                                                       |
| :---------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------- |
| **1. Authentication & Role Demo Cards**   | `/login` — Role-scoped sign-in card, synthetic `@hims.demo` quick-fill buttons, `?next=` open-redirect protection & SSR session gate      | ![Login & RBAC](docs/screenshots/01-login-rbac.png)                           |
| **2. Hospital Operations Dashboard**      | `/dashboard` — Live IST day metrics (`Total Patients`, `Occupied Beds`, `Pending Dues`), OPD queue badges & active IPD table              | ![Hospital Operations Dashboard](docs/screenshots/02-dashboard-overview.png)  |
| **3. Patient Clinical Journey Timeline**  | `/patients/[id]` — 6-stage `JourneyRail` connecting registration (`UHID`), OPD, consultation, IPD bed, billing & discharge                | ![Patient Journey Timeline](docs/screenshots/03-patient-journey-timeline.png) |
| **4. OPD Appointments & IST Slot Picker** | `/appointments` — 30-minute `Asia/Kolkata` slots, status filters (`BOOKED`/`CONFIRMED`/`CHECKED IN`), & DB partial unique slot lock       | ![OPD Appointments](docs/screenshots/04-opd-appointments.png)                 |
| **5. IPD Admissions & Bed Allocation**    | `/admissions` — Ward-grouped `BedPickerBoard` (`AVAILABLE` / `OCCUPIED` / `CLEANING` / `MAINTENANCE`) backed by `FOR UPDATE NOWAIT` + CAS | ![IPD Admissions & Bed Board](docs/screenshots/05-ipd-bed-board.png)          |
| **6. Itemized Billing & Payments Ledger** | `/billing/[id]` — Integer-paise INR lines, `Pre-fill Bed Stay`, `Quick-pick rate`, half-up GST discount/tax & UPI payment history         | ![Billing Ledger](docs/screenshots/06-billing-ledger.png)                     |
| **7. Discharge Gate & Audited Override**  | `/discharges` — Automatic `409` dues enforcement (`Discharge Gate: BLOCKED`) & `ADMIN`-only audited dues override with immutable log      | ![Discharge Gate](docs/screenshots/07-discharge-gate.png)                     |

---

## 4. End-to-End Patient Journey

```mermaid
flowchart LR
    S1["1. Register Patient<br/>next_uhid_seq(yr) -> HIMS-YYYY-NNNNN"] --> S2["2. Book OPD Slot<br/>uniq_doctor_active_appointment_slot"]
    S2 --> S3["3. Save Consultation<br/>Appt -> COMPLETED + Lock"]
    S3 --> S4["4. Create IPD Admission<br/>Auto-Create Bill in TX"]
    S4 --> S5["5. Allocate Bed<br/>NOWAIT + CAS AVAILABLE -> OCCUPIED"]
    S5 --> S6["6. Billing & Payments<br/>Integer Paise + CHECKs"]
    S6 --> S7["7. Discharge Gate<br/>balancePaise == 0 or Admin Override"]
    S7 --> S8["8. Release Bed<br/>DISCHARGED + Bed AVAILABLE"]
```

- **Unified Spine:** Every outpatient appointment, clinical note, prescription, inpatient admission, bed assignment, itemized invoice, payment, and discharge links back to `Patient.id`.
- **Single-TX Coupling:** `createAdmission` reserves the bed, inserts the admission, auto-creates its primary `Bill`, and records `ADMISSION_CREATED` atomically ([ward-admission-service.ts](src/services/ward-admission-service.ts)), preventing unbilled admissions (`ADR-008`).

---

## 5. System Architecture

HIMSS uses a **Modular Monolith** inside Next.js App Router: route handlers stay thin HTTP adapters (`auth` -> `Zod` -> `service` -> `handleApiError`), while business rules, role scoping, transaction boundaries, and locks live inside [src/services/](src/services) and [src/lib/](src/lib).

```mermaid
flowchart TB
    Client["Browser / REST Client"] -->|"HTTPS + HttpOnly Cookie"| Proxy["Edge Gate (src/proxy.ts)<br/>Dashboard JWT Verify · API Origin / Sec-Fetch-Site / Referer"]
    Proxy -->|"SSR Login DB Check (login/page.tsx) & Dashboard UI"| UI["App Router UI (src/app/(auth), src/app/(dashboard), src/components)"]
    Proxy -->|"29 Route Files / 41 Handlers"| API["API Adapters (src/app/api/**)<br/>requireAuth / requireRole · Zod .strict() · normalizePagination"]
    UI -->|"SSR DashboardAuthProvider + debounced AbortController fetch"| API
    API --> Lib["Shared Helpers (src/lib/*)<br/>auth · rbac · rate-limit · patient-identity · money · ist · uhid · db-locks"]
    API --> Services["Domain Services (src/services/*)<br/>assertPermission · withTransaction (15s wait / 25s timeout)"]
    Services --> Prisma["Prisma Client 7.10.1 (@prisma/adapter-pg + pg)"]
    Lib --> Prisma
    Prisma -->|"TLS"| DB[("Neon PostgreSQL 18.7<br/>Partial Indexes · 14 CHECKs · Trigger · LoginAttempt")]
```

### Layer Responsibilities

- **Edge Proxy & SSR Auth Gate ([src/proxy.ts](src/proxy.ts), [login/page.tsx](src/app/%28auth%29/login/page.tsx)):** Edge `proxy.ts` protects `12` dashboard path prefixes by verifying `__Host-hims_session` / `hims_session` JWT signature/`iss`/`aud` and rejects cross-origin `POST`/`PUT`/`PATCH`/`DELETE` `/api/*` requests (`403 FORBIDDEN_ORIGIN`) via `Origin`, `Sec-Fetch-Site: cross-site`, and `Referer`. HTTPS deployments (and `COOKIE_SECURE=true`) issue `__Host-hims_session` (`Secure; HttpOnly; SameSite=Lax; Path=/`, no `Domain`) with clean HTTP localhost/LAN fallback (`hims_session`), dual-cookie read resolution (`readSessionCookieToken`), and dual expiry on logout (`logout/route.ts`). Active-session redirects from `/login` run strictly inside dynamic SSR [login/page.tsx](src/app/%28auth%29/login/page.tsx) via `React.cache()`-memoized `getCurrentUser()` (`User.active`, `sessionVersion`, role parity, and conditional `doctorProfile` join strictly when `role === "DOCTOR"`), preventing Edge redirect loops on revoked tokens (`dce7f80`), while [DashboardAuthProvider](src/components/DashboardAuthProvider.tsx) hydrates client pages without `/api/auth/me` polling.
- **API Route Handlers ([src/app/api/](src/app/api)):** `39` of `47` handlers require `requireAuth()`/`requirePermission()` (`3` public auth/health endpoints + `5` JSON-`404` catchall methods), read streamed byte-capped payloads via [`readJsonBody`](src/lib/api-response.ts) (`4 KB` auth login, `64 KB` domain routes), parse payloads with `.strict()` Zod schemas ([src/validators/](src/validators)), enforce strict integer bounded list pagination (`limit <= 100`), and normalize all errors via [`handleApiError`](src/lib/api-response.ts) emitting `Cache-Control: no-store`.
- **Service & Pure Domain Layers ([src/services/](src/services), [src/lib/](src/lib)):** Services contain zero `NextRequest` imports, enforce centralized `assertPermission()` checks across all `9` modules, and isolate pure domain helpers for paise math ([money.ts](src/lib/money.ts)), `Asia/Kolkata` date/year logic ([ist.ts](src/lib/ist.ts)), Unicode NFKC patient canonicalization ([patient-identity.ts](src/lib/patient-identity.ts)), UHID/bill formatting ([uhid.ts](src/lib/uhid.ts)), and demo-reset guards ([db-safety.ts](src/lib/db-safety.ts)).

---

## 6. Database Design & Structural Invariants

The schema ([prisma/schema.prisma](prisma/schema.prisma)) defines **`16` models** and **`10` enums** evolved through **`11` additive SQL migrations**:

```mermaid
erDiagram
    User ||--o| Doctor : "links account"
    User ||--o{ AuditLog : "actorUserId"
    User {
        string id PK
        string role
        boolean active
        int sessionVersion
    }
    LoginAttempt {
        string key PK
        int failures
        datetime windowStart
        datetime lockedUntil
    }
    Patient ||--o{ Appointment : "books"
    Patient ||--o{ Consultation : "receives"
    Patient ||--o{ Admission : "admitted"
    Patient ||--o{ Bill : "billed"
    Doctor ||--o{ Appointment : "assigned"
    Doctor ||--o{ Consultation : "linked doctor"
    Doctor ||--o{ Admission : "attends"
    Appointment ||--o| Consultation : "completes"
    Consultation ||--o{ PrescriptionItem : "contains"
    Ward ||--o{ Bed : "houses"
    Bed ||--o{ Admission : "allocates"
    Admission ||--o| Bill : "auto-creates"
    Admission ||--o| Discharge : "closes via"
    Bill ||--o{ BillItem : "itemizes"
    Bill ||--o{ Payment : "settles"
```

### Database-Layer Guarantees ([prisma/migrations/](prisma/migrations))

1. **3 Partial Unique Indexes ([`20261215000000_init`](prisma/migrations/20261215000000_init/migration.sql#L430-L441)):**
   - `uniq_doctor_active_appointment_slot` on `"Appointment"("doctorId", "scheduledAt") WHERE status <> 'CANCELLED'`
   - `uniq_active_admission_bed` on `"Admission"("bedId") WHERE status = 'ADMITTED'`
   - `uniq_active_admission_patient` on `"Admission"("patientId") WHERE status = 'ADMITTED'`
2. **12 SQL `CHECK` Constraints ([`20261216000000_financial_check_constraints`](prisma/migrations/20261216000000_financial_check_constraints/migration.sql)):** Enforce positive `BillItem.quantity`, non-negative `unitPricePaise`, `totalPaise = quantity * unitPricePaise`, `0 <= discountPaise <= subtotalPaise`, `0 <= taxRateBps <= 10000`, exact `grandTotalPaise` & `balancePaise` formulas, `0 <= amountPaidPaise <= grandTotalPaise`, `Payment.amountPaise > 0`, and `>=10`-character `overrideReason` whenever `Discharge.adminOverrideUsed = true`.
3. **Immutable `AuditLog` Trigger & Auth Schema ([`20261216100000_auth_audit_security_hardening`](prisma/migrations/20261216100000_auth_audit_security_hardening/migration.sql)):** Adds `User.sessionVersion`, `LoginAttempt`, and trigger `trg_audit_log_immutable` (`BEFORE UPDATE OR DELETE ON "AuditLog"`) blocking SQL edits/deletions unless `hims.allow_audit_purge = 'on'` is set transaction-locally inside guarded demo resets.
4. **E1 Security, Canonical Identity & Authorship ([`20261217000000_phase_e1_security_identity_concurrency`](prisma/migrations/20261217000000_phase_e1_security_identity_concurrency/migration.sql) & [`20261217010000_patient_nfkc_normalization`](prisma/migrations/20261217010000_patient_nfkc_normalization/migration.sql)):** Changes `AuditLog.actorUserId` to nullable (`ON DELETE SET NULL`) for anonymous failed-login logs, adds `LoginAttempt_updatedAt_idx`, adds `Patient.canonicalName` / `canonicalPhone` (`Patient_canonicalName_canonicalPhone_idx`) aligned to Unicode NFKC + `+91`/`0` Indian phone normalization, and adds `Consultation.authoredByUserId` (`Consultation_authoredByUserId_idx`).
5. **Gate 3 `EXPLAIN`-Verified Query Indexes ([`20261217020000_gate3_verified_query_indexes`](prisma/migrations/20261217020000_gate3_verified_query_indexes/migration.sql)):** Adds `7` targeted B-tree/partial indexes (`Patient_createdAt_idx`, `Appointment_scheduledAt_idx`, `Admission_attendingDoctorId_admissionAt_idx`, `Bill_createdAt_idx`, `idx_bill_open_balance`, `Discharge_dischargeAt_idx`, `AuditLog_createdAt_idx`) verified automatically via `npm run verify:pg-objects`.
6. **Milestone 01 Payment Idempotency ([`20261217030000_payment_idempotency`](prisma/migrations/20261217030000_payment_idempotency/migration.sql)):** Adds `Payment.idempotencyKey` (`VARCHAR(128)`) and SHA-256 `Payment.requestHash` (`VARCHAR(64)`), unique index `Payment_billId_idempotencyKey_key`, and SQL `CHECK` constraints `Payment_idempotency_key_len` and `Payment_request_hash_present`.
7. **Milestone 02 Privilege Hardening ([`20261217040000_privilege_separation_audit_guard`](prisma/migrations/20261217040000_privilege_separation_audit_guard/migration.sql)):** Tightens `prevent_audit_log_mutation()` so `hims.allow_audit_purge = 'on'` requires `pg_has_role(..., table_owner)` and revokes implicit `PUBLIC` grants on schema `public`, paired with least-privilege runtime role `hims_app` and read-only `hims_audit_reader` ([DATABASE_PRIVILEGE_SEPARATION.md](docs/security/DATABASE_PRIVILEGE_SEPARATION.md), [DISASTER_RECOVERY.md](docs/operations/DISASTER_RECOVERY.md)).
8. **Batch 1 Correctness & Sequence Isolation ([`20261218010000_payment_status_no_charge_enum`](prisma/migrations/20261218010000_payment_status_no_charge_enum/migration.sql) & [`20261218020000_batch1_correctness`](prisma/migrations/20261218020000_batch1_correctness/migration.sql)):** Adds `PaymentStatus.NO_CHARGE` cleanly in its own committed TX (backfilling `0`-paise bills), adds `AuditLog.seq` `IDENTITY` + separate append-only `AuditExport` checkpoint table, replaces legacy counters/global sequences with pre-created `uhid_2026..2035_seq` / `bill_2026..2035_seq` and `SECURITY DEFINER` `next_uhid_seq(int)` / `next_bill_seq(int)` helpers (`GRANT EXECUTE` strictly to `hims_app`).
9. **Increment 2 Ledger Refunds & Serialized Trigger Audit Hash Chain ([`20261219000000`](prisma/migrations/20261219000000_payment_kind_and_refund_audit/migration.sql), [`20261219010000`](prisma/migrations/20261219010000_audit_log_hash_chain_trigger/migration.sql), [`20261219020000`](prisma/migrations/20261219020000_serialize_audit_seq_in_chain_trigger/migration.sql), & [`20261219030000`](prisma/migrations/20261219030000_prevent_audit_seq_rewind/migration.sql)):** Adds `enum PaymentKind` (`PAYMENT` | `REFUND`), `Payment.kind` / `reason` / `Payment_billId_kind_idx` & `Payment_refund_reason_required` `CHECK`; provisions `AuditChainState` (`id=1`), `AuditLog.prevHash`/`recordHash` + deterministic backfill (`AuditLog_prev_hash_hex`/`record_hash_hex` `CHECK`s), and zero-extension `SECURITY DEFINER` `trg_audit_log_seal_chain` (`BEFORE INSERT`, assigning `NEW."seq"` inside `AuditChainState FOR UPDATE` with non-rewinding sequence sync, `pg_catalog.sha256`, & `COLLATE "C"` `canonicalize_jsonb` so `ORDER BY seq` strictly equals hash-chain order) + `trg_audit_log_purge_sync` with zero `hims_app` access on `AuditChainState`.

---

## 7. Authentication, Authorization & Security Engineering

```mermaid
flowchart TD
    Req["HTTPS Request"] --> Headers["Security Headers (next.config.ts)<br/>CSP frame-ancestors 'none' · XFO DENY · nosniff · Referrer-Policy"]
    Headers --> Proxy["Origin Guard (src/proxy.ts)<br/>Mutating /api/* rejects mismatched Origin, Sec-Fetch-Site=cross-site, cross Referer"]
    Proxy --> AuthCheck["requireAuth() (src/lib/auth.ts)<br/>Verify HS256 JWT (8h, iss, aud, ver) + DB User.active & sessionVersion"]
    AuthCheck -->|"Invalid / Disabled / Revoked"| R401["401 + Cache-Control: no-store"]
    AuthCheck --> RBAC["requireRole() + Service Scoping (src/services/*)"]
    RBAC -->|"Wrong Role / Uninvolved Patient"| R403["403 Forbidden"]
    RBAC -->|"RECEPTION"| Mask["Redacts Consultation Notes ({ redacted: true })"]
    RBAC -->|"DOCTOR"| DocScope["Own Patients & Admissions Only (Zero Bills / Peer Notes)"]
    RBAC -->|"ADMIN"| AdminOps["Users, Beds, Reports, Dues Override + AuditLog"]
```

### Security Status Summary (`Stage D + Phase E1 + Gates 2–4 Verification`)

Stage D (`ca2a423`, `fa63d00`, `67ad5fd`) and subsequent **Phase E1 & Gates 2–4** commits (`98aaf3a`–`bdde797`) remediated all critical/high findings identified in the Stage D audit (`R-01`–`R-12`) and G0 autopsy (`GM-01`–`GM-05`), verified against real PostgreSQL (`npm run test:pg`: `27/27` tests on isolated `audit-staging` & clean empty DB `himss_gate4_ci`) and live headless Chrome:

| Control / Area                                                 | Verified State (`Code` + Real Postgres & Chrome Evidence)                                                                                                                                                                                                                                                                                                                                                                                                                     | Residual Scope / Operational Notes                                                                                                                                                     |
| :------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Session & Redirects** (`R-03`, `R-04`)                       | **Implemented & Chrome Verified (`dce7f80`):** `bcryptjs` (`10` rounds), protocol-gated `__Host-hims_session` (`Secure; HttpOnly; SameSite=Lax; Path=/` on HTTPS with `hims_session` HTTP fallback & dual-cookie cleanup) `8h` JWT (`iss`, `aud`), `React.cache()` `getCurrentUser()` with `DOCTOR`-only `doctorProfile` join, `sessionVersion` increment on logout/password/role/active updates (`401` on replay), `getSafePostLoginPath` blocks `//`, `/\`, `/api/`, dynamic SSR `/login` guard prevents Edge loops, and client `401` calls `POST /api/auth/logout` before redirecting. | Production `AUTH_SECRET < 32` chars logs warning instead of aborting ([auth.ts](src/lib/auth.ts)); revocation clears `sessionVersion` user-wide across concurrent logins. |
| **Login Throttling** (`R-02`, `GM-01`, `I2.2`, `ADR-027`)        | **Remediated & PG Verified (`increment2`, Sprint 1):** Atomic pre-verification `reserveLoginAttempt` SQL `INSERT ... ON CONFLICT DO UPDATE` (`ipEmail -> email -> ip`, `VERCEL=1` strict `x-vercel-forwarded-for`, `>=2` distinct IPs required before global email lockout, `DUMMY_PASSWORD_HASH` timing equalization, plus `enforceActorRateLimit` on `audit-logs/export` `10/60s` & `reports/overview` `30/60s`), failing closed on DB errors (`500`). | Throttling state lives in PostgreSQL `LoginAttempt` (`LoginAttempt_updatedAt_idx`), trading memoryless CDN speed for transactional atomicity (`ADR-011`, `ADR-026`, `ADR-027`). |
| **RBAC, Authorship & DTOs** (`R-01`, `GM-03`, `GM-05`, Gate 3) | **Remediated & PG Verified (`fa5d8b7`, `91542f5`):** `assertPermission` enforced directly across all `9` domain services (`service-auth.test.ts`); `saveConsultation` rejects `ADMIN` authorship (`DOCTOR` only), locks `Appointment` via `FOR UPDATE`, and stamps `authoredByUserId`; SQL projections exclude `patient.phone` from `DOCTOR` appointment lists, redact clinical notes from `RECEPTION` / `getBillById`, and omit staff contacts from non-Admin `listDoctors`. | Concurrent `User` role demotions/deactivations preserve `>=1` active `ADMIN` (`tests/pg/gate2-concurrency.pg.test.ts`).                                                                |
| **Patient Identity Concurrency** (`R-11`, `GM-02`)             | **Remediated & PG Verified (`48e21d2`, `dc0c4e7`):** `createPatient` and `updatePatient` acquire a transaction advisory lock (`pg_advisory_xact_lock`) keyed by Unicode NFKC + Indian `+91`/`0` canonical `(canonicalName, canonicalPhone)` (`Patient_canonicalName_canonicalPhone_idx`), serializing concurrent duplicate registrations while permitting shared family numbers cleanly; twins require `confirmDuplicate` override, and mutations emit `AuditLog` events.     | Historical unlinked records require running `scripts/check-patient-duplicates.ts` prior to production migrations.                                                                      |
| **Headers, CSRF & Audit** (`R-06`, `R-07`, `I2.3`, `ADR-027`, `ADR-028`) | **Implemented & Chromium Verified:** Per-request Web Crypto CSP nonces in [proxy.ts](src/proxy.ts) (`script-src`/`style-src` with `'strict-dynamic'`, zero `'unsafe-inline'`, `default-src 'none'` on `/api/*`, `0` `securitypolicyviolation` events), `HSTS`, `COOP: same-origin`, `CORP: same-origin`, `nosniff`, `XFO: DENY`, `Sec-Fetch-Site: cross-site` & `Referer` CSRF rejection (`403`), JSON `404` catchall (`/api/[...catchall]`), streamed `4 KB`/`64 KB` `readJsonBody` caps, fail-closed `AuditExport` checkpoints, `trg_audit_log_immutable`, and `SECURITY DEFINER` `trg_audit_log_seal_chain` (`AuditChainState`). | External SIEM export (`180`-day CERT-In retention) & formal legal/DPO review tracked in [ENTERPRISE_READINESS_CHECKLIST.md](docs/compliance/ENTERPRISE_READINESS_CHECKLIST.md). |
| **Dependencies** (`R-05`, `G4.4`, `ADR-022`, `ADR-025`)         | **Upgraded to Prisma `7.10.1` (`0` critical):** `zod@4.6.7` (`GHSA-mrhx-c7xc-m3w5`) and `deepmerge-ts` (`GHSA-ggr8-5vv4-36mx`) resolved. Switched runtime cleanly to Rust-free `@prisma/adapter-pg@7.10.1` + `pg@8.23.1` (`0` `.node` engine binaries in `.next/server` traces), gated in CI via failing-closed expiring allowlist ([audit-allowlist.json](audit-allowlist.json) / `npm run audit:deps`). | `3 high` upstream CLI build-time advisories remain strictly via devDependency `prisma -> @prisma/config -> effect <=3.22.0` (`GHSA-7589-6fvf-x4pw`, allowlisted with expiry `2027-03-31`; never bundled into Next.js runtime). |
| **Public Demo Accounts**                                       | Synthetic `@hims.demo` accounts published for evaluation walkthrough only, isolated from cloud IAM and protected from accidental prod resets by `assertSafeDemoReset`.                                                                                                                                                                                                                                                                                                        | `/login` remains a public evaluation showcase until demo seed buttons/credentials are disabled for private clinical deployment.                                                        |

---

## 8. Transaction Safety & Concurrency Engineering

Multi-step writes run via [`withTransaction`](src/lib/prisma.ts#L18-L25) (`maxWait: 15000 ms`, `timeout: 25000 ms`; global `createPgPrismaClient` defaults aligned across `@prisma/adapter-pg`), fetching static validations pre-transaction to minimize lock duration. [db-locks.ts](src/lib/db-locks.ts) enforces one canonical deadlock-free lock hierarchy (**`Bill -> Admission -> Bed`**) and uses **`lockBedNowait` (`FOR UPDATE NOWAIT` catching `SQLSTATE 55P03`)** plus compare-and-set (`UPDATE "Bed" ... WHERE status = 'AVAILABLE'`) so contending inpatient admissions fail immediately with **`409 BED_NOT_AVAILABLE`** instead of queuing into `20s+` timeouts.

```mermaid
sequenceDiagram
    participant C1 as Client 1 (Patient A)
    participant C2 as Clients 2..8 (Patients B..H)
    participant Svc as createAdmission()
    participant DB as Neon PostgreSQL (Bed GW-101)

    par 8 Simultaneous Admission Requests
        C1->>Svc: POST /api/admissions (bedId = GW-101)
        C2->>Svc: POST /api/admissions (bedId = GW-101)
    end
    Svc->>DB: Pre-TX read (Patient, Doctor, Bed)
    Svc->>DB: C1 executes SELECT ... FOR UPDATE NOWAIT
    DB-->>Svc: C1 holds bed row lock
    Svc->>DB: C2..C8 attempt SELECT ... FOR UPDATE NOWAIT
    DB-->>Svc: Immediate SQLSTATE 55P03
    Svc-->>C2: Fast 409 BED_NOT_AVAILABLE (0 x 500 timeout)
    Svc->>DB: C1 CAS Bed (AVAILABLE -> OCCUPIED) + Admission + Bill + AuditLog
    DB-->>Svc: Commit (uniq_active_admission_bed enforced)
    Svc-->>C1: 201 Created
```

### Empirical Concurrency Outcomes (Real PostgreSQL `npm run test:pg` Suite)

- **8-Way Bed Allocation Burst (`CC-02` / `R-10`):** Serialized cleanly via `FOR UPDATE NOWAIT` + compare-and-set -> **`1` winner, `7` fast `409` rejections, `0` internal `500` timeouts** (`tests/pg/gate2-concurrency.pg.test.ts`).
- **8-Way Slot Race (`CC-01`), Payment Races (`CC-03`), & Double Discharge (`CC-04`):** Single winner per contested slot/payment/discharge, deterministic `409`/`422` conflicts, bed release on settled discharge, and rollback preservation on failures.
- **Patient Identity & Clinical Consultation Races (`GM-02`, `GM-03`):** `pg_advisory_xact_lock` serializes concurrent NFKC identical `(fullName, phone)` registrations (`1` created, sibling `409` without blocking distinct family members sharing a phone); `lockAppointmentForUpdate` serializes concurrent consultations (`409 CONSULTATION_LOCKED`).
- **Admin Governance Race (`H-11`):** Mixed concurrent `ADMIN` deactivation + role demotion transactions preserve `>=1` active `ADMIN` (`tests/pg/gate2-concurrency.pg.test.ts`).

---

## 9. Financial Integrity Model

```mermaid
flowchart LR
    Items["BillItem Writes (POST/PATCH/DELETE)<br/>quantity * unitPricePaise"] --> Lock["lockBillForUpdate (FOR UPDATE)<br/>+ Admission Status Check"]
    Adj["Adjustments / Payments<br/>discountPaise · taxRateBps · Payment"] --> Lock
    Lock --> Recalc["recalculateBillInTx()<br/>Integer Half-Up Tax + Balance"]
    Recalc --> Checks["PostgreSQL 14 CHECKs + Unique Idempotency<br/>Bill / BillItem / Payment"]
    Checks -->|"19 SQL CHECKs + PaymentKind"| Dis["processDischarge()<br/>Bill -> Admission -> Bed Locks"]
    Dis -->|"balancePaise == 0"| Release["Discharge + Admission DISCHARGED<br/>+ Bed AVAILABLE"]
    Dis -->|"balancePaise > 0 & Non-Admin"| Block["409 OUTSTANDING_DUES_BLOCKED"]
    Dis -->|"balancePaise > 0 & ADMIN + >=10-char Reason"| Override["Audited DISCHARGE_DUES_OVERRIDE<br/>+ Bed AVAILABLE"]
```

- **Pure Integer Arithmetic ([money.ts](src/lib/money.ts)):** All currency fields store **32-bit signed integer paise (`INT4`, `₹1.00 = 100 paise`)**; decimal strings parse via `rupeesToPaise`/`percentToBps` without float multiplication; GST computes via integer half-up division: `Math.floor((taxablePaise * taxRateBps + 5000) / 10000)`.
- **`INT4` Overflow Guard (`GM-04a` Remediated):** [src/validators/billing.ts](src/validators/billing.ts) caps `quantity * unitPricePaise <= 1,000,000,000` paise (`₹1,00,00,000`) at the Zod boundary (`400`), and service calculations enforce PostgreSQL `INT4` bounds (`2,147,483,647` max) before write so oversized bills fail cleanly (`AppError`) instead of overflowing in SQL (`tests/pg/e1-remediation.pg.test.ts`).
- **Retry-Safe Payment Idempotency, `PaymentKind` Refunds & `25P02` Elimination ([PAYMENT_IDEMPOTENCY.md](docs/finance/PAYMENT_IDEMPOTENCY.md)):** `POST /api/bills/[id]/payments` & `ADMIN`-only `POST /api/bills/[id]/refunds` accept `Idempotency-Key` (`8–128` ASCII chars; automatically anchored in [billing/[id]/page.tsx](src/app/%28dashboard%29/billing/%5Bid%5D/page.tsx)) and execute atomic `INSERT ... ON CONFLICT ("billId", "idempotencyKey") DO NOTHING RETURNING "id"`, recovering cleanly without `25P02` TX aborts to return `200 OK` (`Idempotency-Replayed: true`) or `409 IDEMPOTENCY_CONFLICT`. Paid-bill downward edits fail closed (`409 CREDIT_BALANCE_REQUIRES_REFUND`) until balanced by an audited `ADMIN` `REFUND` (`derivePaymentCreditSummary`), and empty zero-item bills require an audited Admin override (`409 NO_BILL_ITEMS`).

---

## 10. Performance, Query Plans & Complexity Analysis

### Pre-Gate-3 Baseline Latency (`http://127.0.0.1:3199` -> Neon `audit-staging` `aws-us-east-1`)

Measured across `10` sequential requests during the `G0` baseline prior to Gate 3 indexing (`baseline RTT = 295.53 ms` on `GET /api/health`):

| Endpoint                                       | Warmup (ms) | `p50` (ms) | `p95` (ms) | `max` (ms) | Payload Bytes | Observed RTT Multiplier (`p50 / 295.5`)               |
| :--------------------------------------------- | ----------: | ---------: | ---------: | ---------: | ------------: | :---------------------------------------------------- |
| `GET /api/health`                              |    `297.58` |   `295.53` |   `297.58` |   `298.53` |          `80` | `1.0x`                                                |
| `GET /api/patients?q=ravi`                     |   `1174.68` |   `870.71` |   `872.00` |  `1156.81` |          `63` | `~3.0x`                                               |
| `GET /api/audit-logs`                          |   `1730.40` |  `1157.34` |  `1160.64` |  `1444.14` |        `6846` | `~3.9x`                                               |
| `GET /api/bills`                               |   `2600.03` |  `1732.50` |  `1734.60` |  `2029.36` |        `1964` | `~5.9x`                                               |
| `GET /api/wards`                               |   `2597.04` |  `1732.07` |  `1740.59` |  `2018.49` |        `4464` | `~5.9x`                                               |
| `GET /api/appointments?limit=1` _(pre-Gate 3)_ |   `3174.77` |  `1733.59` |  `1746.61` |  `2018.88` |        `2754` | `~5.9x` _(historical; pagination added in `91542f5`)_ |
| `GET /api/reports/overview`                    |   `2878.30` |  `2593.91` |  `2883.60` |  `2886.03` |        `3494` | `~8.8x`                                               |
| `GET /api/admissions`                          |   `4329.89` |  `2601.91` |  `2886.38` |  `3050.04` |        `4128` | `~8.8x`                                               |
| `GET /api/dashboard`                           |   `6039.63` |  `2935.26` |  `4331.56` |  `4903.50` |        `4584` | `~9.9x` (`max 16.6x`)                                 |

_Note on Production Topology:_ Vercel (`himss-portal`, region `iad1`) is co-located in `us-east-1` with Neon PostgreSQL (`aws-us-east-1`), avoiding cross-continent DB RTT in serverless execution.

### Gate 3 & Gate 4 Query, Pagination & Client Optimizations (`91542f5`–`9290396`)

- **Bounded Pagination (`91542f5`, `0312313`):** All list endpoints (`patients`, `appointments`, `consultations`, `admissions`, `discharges`, `bills`, `wards`, `doctors`, `users`, `audit-logs`) enforce bounded `page` / `limit <= 100` (`normalizePagination`), verified against real Postgres (`gate3-dto-pagination.pg.test.ts`).
- **Evidence-Gated Indexing ([`20261217020000_gate3_verified_query_indexes`](prisma/migrations/20261217020000_gate3_verified_query_indexes/migration.sql)):** Added `7` `EXPLAIN`-verified B-tree/partial indexes on hot sort/filter paths (`Patient_createdAt_idx`, `Appointment_scheduledAt_idx`, `Admission_attendingDoctorId_admissionAt_idx`, `Bill_createdAt_idx`, `idx_bill_open_balance`, `Discharge_dischargeAt_idx`, `AuditLog_createdAt_idx`). Intentionally **omitted** `pg_trgm` GIN indexes on `Patient` after `5,000`-row benchmarks showed a `2.9x` insert slowdown (`0.10 ms -> 0.29 ms`) and `728 kB` index overhead while Postgres still chose `Seq Scan` (`cost 213.91 < 347.05`).
- **Frontend Roundtrip & Cancellation Elimination (`cf98192`):** Shared SSR [`DashboardAuthProvider`](src/components/DashboardAuthProvider.tsx) eliminated redundant `/api/auth/me` polling (`0` post-login calls verified in Chrome), and [`use-debounced-value.ts`](src/lib/use-debounced-value.ts) + `AbortController` search cancellation prevented stale-response race flashes (`0` error alerts during race probe in Chrome).

---

## 11. Engineering Challenges & Solutions

| Challenge Encountered                           | Root Cause Found                                                                         | Solution Shipped                                                                                                       | Observed Proof                                                                     |
| :---------------------------------------------- | :--------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- |
| **Neon Cloud TX Timeouts**                      | Prisma default `2000–5000 ms` TX expired across WAN hops + cold `-pooler` TLS handshakes | `createPgPrismaClient` IPv4-first DNS + `30s` connect + `withTransaction` (`15s` wait / `25s` timeout)                 | [prisma-factory.ts](src/lib/prisma-factory.ts) · [prisma.ts](src/lib/prisma.ts)    |
| **8-Way Bed Burst `500`s (`R-10`)**             | Blocking `FOR UPDATE` queued contending callers past `20s` (`P2028`)                     | `lockBedNowait` (`55P03`) + single CAS bed update + `P2028 -> 409`                                                     | `audit-staging`: `201=1`, `409=7`, `5xx=0`                                         |
| **UTC/IST Midnight Drift**                      | Node server UTC shifted `00:00–05:30 IST` KPIs & Jan 1 UHID rollovers                    | Explicit `Asia/Kolkata` date/year formatters ([ist.ts](src/lib/ist.ts))                                                | Unit boundary tests ([rbac-ist.test.ts](tests/unit/rbac-ist.test.ts))              |
| **Indian Phone & NFKC Dedup (`R-11`, `GM-02`)** | Concurrent & Unicode NFKC variants bypassed literal string equality checks               | `pg_advisory_xact_lock` on NFKC `(canonicalName, canonicalPhone)` ([patient-identity.ts](src/lib/patient-identity.ts)) | `test:pg` concurrent identical + twin + NFKC tests pass                            |
| **Doctor Peer PHI Disclosure (`R-01`)**         | Missing `DOCTOR` care-relation filters across patient/admission/dashboard APIs           | Care-scoped queries & clinical/billing redaction (`ca2a423`)                                                           | [doctor-isolation.test.ts](tests/integration/doctor-isolation.test.ts) + `test:pg` |
| **Discount `CHECK` Crashing `500` (`R-12`)**    | `discountPaise > subtotalPaise` hit SQL `CHECK` `23514` unhandled                        | Pre-validation in `recalculateBillInTx` + `P2004 -> 422` (`fa63d00`)                                                   | Returns `422 DISCOUNT_EXCEEDS_SUBTOTAL`                                            |
| **Revoked Session `/login` Loop**               | Edge `proxy.ts` redirected valid-signature JWT cookies at `/login` before DB check       | Moved `/login` redirect to dynamic SSR `getCurrentUser()` + `POST /api/auth/logout` on `401` (`dce7f80`)               | Chrome verified `?reauth=1` render & `401 -> /login`                               |
| **Windows Sandbox Builds**                      | Turbopack NTFS junctions hit `os error 5` in restricted local shells                     | Preserved Vercel `build` + added `npm run build:webpack` (`ADR-009`)                                                   | Verified `npm run build:webpack` & CI `next build`                                 |

---

## 12. Architectural Decision Records

Chronological records `ADR-001`–`ADR-009` are documented in [docs/decisions.md](docs/decisions.md); `ADR-010`–`ADR-012` capture Stage D security decisions ([11_REMEDIATION_VERIFICATION_AND_RELEASE_EVIDENCE.md](docs/audit/11_REMEDIATION_VERIFICATION_AND_RELEASE_EVIDENCE.md)); `ADR-013`–`ADR-017` cover E1/Gates 2–4 and Milestone 01:

| ADR         | Chosen Architecture                                                                | Alternatives Rejected                                                 | Accepted Trade-Off                                                                                                                                                                       |
| :---------- | :--------------------------------------------------------------------------------- | :-------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ADR-001** | Next.js Modular Monolith                                                           | Split React SPA + Express/Fastify API                                 | Tighter Vercel deploy coupling vs zero CORS & shared TXs                                                                                                                                 |
| **ADR-002** | Partial Unique Indexes + CAS                                                       | App-level `findFirst` guards only                                     | PostgreSQL-specific migration SQL                                                                                                                                                        |
| **ADR-003** | `INT4` Paise + Half-Up Integer Tax                                                 | Float numbers / `NUMERIC` strings                                     | Forms convert INR <-> paise; cap at ₹2.14 crore (`INT4`)                                                                                                                                 |
| **ADR-004** | 3 MVP Roles + Clinical Redaction                                                   | Shared unredacted patient JSON; 6 roles day-1                         | Nurse/Lab workflows deferred post-MVP                                                                                                                                                    |
| **ADR-005** | Audited `ADMIN` Override on Discharge                                              | Hard zero-exception block or silent override                          | Mandatory `>=10`-char reason & immutable audit log                                                                                                                                       |
| **ADR-006** | `withTransaction` (`10s` / `20s`)                                                  | Default `5s` timeout                                                  | Requires keeping heavy reads outside transactions                                                                                                                                        |
| **ADR-007** | Explicit `Asia/Kolkata` Date Helpers                                               | Server-local `Date` methods                                           | Assumes single-facility IST hospital deployment                                                                                                                                          |
| **ADR-008** | Auto-Bill on Admission + Rate Constants                                            | Manual separate bill creation + `ChargeCatalog` table                 | Quick-pick catalog edited in [rates.ts](src/lib/rates.ts)                                                                                                                                |
| **ADR-009** | Standard `npm` + `build:webpack`                                                   | `pnpm` + Turbopack only                                               | Maintains `--webpack` fallback for restricted Windows                                                                                                                                    |
| **ADR-010** | `lockBedNowait` (`FOR UPDATE NOWAIT`)                                              | Blocking queue (`FOR UPDATE`)                                         | Immediate `409` on contention (requires client retry)                                                                                                                                    |
| **ADR-011** | Postgres `sessionVersion` + `LoginAttempt`                                         | External Redis cluster (Upstash)                                      | Indexed DB lookup per request (no extra vendor)                                                                                                                                          |
| **ADR-012** | `trg_audit_log_immutable` Trigger                                                  | App-only append convention                                            | Local resets require `SET LOCAL hims.allow_audit_purge = 'on'`                                                                                                                           |
| **ADR-013** | Advisory Lock + Non-Unique NFKC Columns                                            | Unique DB constraint on `(canonicalName, canonicalPhone)`             | Preserves shared family numbers & explicit twin override                                                                                                                                 |
| **ADR-014** | Omit `pg_trgm` GIN Indexes at MVP Scale                                            | Adding GIN indexes despite `Seq Scan` wins                            | Re-evaluate once `Patient` exceeds `~50k` rows (`5k` benchmark negative)                                                                                                                 |
| **ADR-015** | DB-Backed SSR `/login` Redirect (`dce7f80`)                                        | Stateless JWT redirect inside Edge `proxy.ts`                         | Eliminates revoked-session bounce loop at minor SSR DB read                                                                                                                              |
| **ADR-016** | Initial `G4.4` Deferred Prisma 7 Pin (**Status: Superseded by `ADR-022`**) | Blind `npm audit --force` before adapter refactor                     | Replaced by `ADR-022` (`prisma@7.10.1` + `@prisma/adapter-pg` + `prisma.config.ts`)                                                                                                    |
| **ADR-017** | Scoped `(billId, idempotencyKey)` + `requestHash` Inside TX                        | Separate key-lock table or pre-TX insert                              | Zero stuck keys on TX rollback; `409` on tampered reuse ([PAYMENT_IDEMPOTENCY.md](docs/finance/PAYMENT_IDEMPOTENCY.md))                                                                  |
| **ADR-018** | Three-Role Postgres Separation (`hims_app` / `hims_audit_reader` / `neondb_owner`) | Single DB-owner `DATABASE_URL`; Neon default `read_write`/`read_only` | Blocks runtime DDL/ledger tamper (deployed to staging, CI & prod; external exports in Milestone 03) ([DATABASE_PRIVILEGE_SEPARATION.md](docs/security/DATABASE_PRIVILEGE_SEPARATION.md)) |
| **ADR-019** | Offline `Ed25519`/`HMAC` Signed SHA-256 JSONL Audit Exports                        | Unsigned SQL dumps or storing signing keys inside DB                  | Detects modification, deletion, insertion, reordering & DB-owner chain rewrites without DB access ([AUDIT_EXPORT_VERIFICATION.md](docs/security/AUDIT_EXPORT_VERIFICATION.md))           |
| **ADR-022** | Rust-Free Prisma `7.10.1` (`@prisma/adapter-pg` + `pg`) + `prisma.config.ts`       | Legacy Prisma 6 Rust engine binary (~32 MB/lambda)                    | Eliminates `.node` query-engine traces; verified `42804` cast & `driverAdapterError` fixes via `40/40` Neon PG tests                                                                     |
| **ADR-023** | Admin `GET /api/audit-logs/export` & Browser WebCrypto Chain Check                 | Shell-only audit export (`npm run audit:export`)                      | One-click downloadable bundle preserving Milestone 03 runtime key separation (`mode: "unsigned"` default on runtime)                                                                     |
| **ADR-024** | Batch 1 Correctness (`AuditExport`, `ON CONFLICT`, `NO_CHARGE`, Per-Year Sequences) | Self-referential `AuditLog` export traces, `P2002` recovery, 1 global seq | Byte-identical consecutive exports (`2000`/`3000` cursor paging), zero `25P02` aborts (`recordPaymentWithStatus` / `createAdmission` use bare `ON CONFLICT DO NOTHING`; `createBillInTx` retains `extractP2002TargetString`), `NO_BILL_ITEMS` & refund guards, `next_uhid_seq(year)` without runtime `CREATE` |
| **ADR-025** | Protocol-Gated `__Host-` Cookies, Cached `DOCTOR`-Only Join, Expiring Allowlist, `90d` Horizon, In-TX Payment Read & R1–R8 Export/CI Hardening | Hard `__Host-` HTTP breakage, unconditional `doctorProfile` join, `continue-on-error` audit, unbounded future slots, post-commit pool bursts, WAN-blocked CI | HTTPS issues `__Host-hims_session` (`hims_session` HTTP fallback); `React.cache()` `getCurrentUser()` omits `doctorProfile` unless `DOCTOR`; `audit-allowlist.json` fails closed; `MAX_BOOKING_HORIZON_DAYS = 90`; `relationJoins` + in-TX `fetchFullBill(tx)` caps 8-way burst at `10` connections (`< 16`, `5s` timeout, `max: 24` belt); `verifyPageSet` + Zod `INT8` cursor + `3000` cap + `reltuples` tail + `AuditExport` `UPDATE`-denied ACL check + crash-safe `finally` scale purge + `scripts/cutover.sh`; `pg-verify` runs `test:pg` twice on `postgres:18` & nightly `pg-staging` |
| **ADR-026** | Increment 2: `PaymentKind` Refunds, Atomic `reserveLoginAttempt`, `SECURITY DEFINER` Audit Hash-Chain Trigger & Playwright Browser CI | Mutable payment reversals, passive post-`bcrypt` counters, export-time-only chain hashing, unautomated UI regression checks | `PaymentKind` (`PAYMENT`/`REFUND`) with `ADMIN` refunds (`POST /api/bills/[id]/refunds`); atomic `reserveLoginAttempt` pre-auth reservation (`ipEmail -> email -> ip`); `AuditChainState` + serialized `NEW."seq"` trigger (`20261219020000`/`20261219030000`) + TS byte-parity test; blocking `browser-verify` CI job; PITR restore drill & prod rollout (`16` migrations) |
| **ADR-027** | Milestone 06 Stage B — Sprint 1 Security Hardening (Zero Migration) | Single-IP global email lockout, blind `cf-connecting-ip`, unthrottled exports/reports, missing-user timing skip, HTML 404 on `/api/*`, swallowed checkpoint error, uncapped `request.json()` | `MIN_DISTINCT_IPS_FOR_EMAIL_LOCK = 2`; strict `VERCEL=1` proxy selection; `enforceActorRateLimit` (`10/60s`, `30/60s`); `DUMMY_PASSWORD_HASH`; `/api/[...catchall]` JSON `404`; `HSTS`/`COOP`/`CORP`; fail-closed `AuditExport`; streamed `readJsonBody` (`4 KB`/`64 KB`); strict integer `parseListPagination` |
| **ADR-028** | Per-Request Cryptographic CSP Nonces (`src/proxy.ts`) | Static `'unsafe-inline'` CSP in `next.config.ts` | Web Crypto 128-bit nonce per HTML request (`script-src`/`style-src` `'nonce-...'`, `'strict-dynamic'`, zero `'unsafe-inline'`), `default-src 'none'` on `/api/*`, `force-dynamic` `layout.tsx`, Chromium `securitypolicyviolation` + CDP `AXTree` checks |

---

## 13. Testing Evidence & QA Matrix

| Tier                                                | What Is Covered                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Executed Command / Artifact                                                                                                 | Verified Status & Exact Scope Boundary                                                                                                     |
| :-------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| **Typecheck & Lint**                                | Strict TS (`tsc --noEmit`) & ESLint                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `npm run typecheck && npm run lint`                                                                                         | **PASS** — `0` errors observed                                                                                                             |
| **Unit & Mocked Integration (`28` files)**          | `23` unit suites (`fast-check` integer-paise & `NO_CHARGE` properties, Money/UHID/`PaymentKind`/credit derivation/Refund guard/`99,999` cap, Auth validators, `__Host-` cookie config, Middleware trace isolation, Driver-adapter helpers, Expiring `audit:deps` allowlist, IST/RBAC, DB safety, Validators, A11y DOM, Service auth, API DB/security alerts, `computeDbAuditRecordHash`/`verifyPageSet`/Zod cursor/`reltuples` decoupled `AuditExport` + fail-closed checkpoint + `BigInt` projection + WebCrypto levels, Perf lab quantile math, Payment idempotency & `P2028` recovery, DTO/strict Pagination, Frontend client, Sprint 1 DoS/proxy/actor throttling & atomic `reserveLoginAttempt`, Session revocation) + `5` integration suites (`47`-handler HTTP `authz-matrix` parity & red-test, JSON `404` catchall, `413` byte caps, dummy bcrypt timing, `TOO_FAR_FUTURE_APPOINTMENT`) | `npm test` (`npx vitest run`) | **PASS (`28` files / `145` tests)** — Mocked Prisma layer verified offline |
| **Real PostgreSQL CI Suite (`8` suites)**           | Unmocked `CC-01`–`CC-04` races (`2..89d` realistic slot horizon), Increment 2 (`PaymentKind` refunds / `ADMIN` RBAC / `CHECK` / `8`-way idempotency / `B1.4` recovery; `20`-way concurrent `reserveLoginAttempt`; `SECURITY DEFINER` `AuditLog` SHA-256 trigger parity), Sprint 1 single-IP global lockout isolation & `enforceActorRateLimit`, Batch 1 (`verifyPageSet` & `AuditExport` idempotency/cursors, `25P02`-free `ON CONFLICT` collisions, `NO_BILL_ITEMS` & `CREDIT_BALANCE_REQUIRES_REFUND` guards, `40`-concurrent per-year UHIDs, sequence headroom), Milestone 01 idempotency (`5/5` direct-endpoint streak at `5s` timeout, `relationJoins` in-TX read `max=10` `pg_stat_activity` burst check), Milestone 02 role isolation (`hims_app`, `hims_audit_reader`, `AuditExport` `INSERT`/`UPDATE`/`DELETE` ACL check, `0` `AuditChainState` grants), Milestone 03 CLI `--prev-manifest` export/verify, NFKC identity, `Consultation`, `INT4`, `Admin` floor, DTO pagination | `npm run test:pg` (`vitest.pg.config.ts`) | **PASS (`8` suites / `51` tests)** — Local `e1-remediation` (`17/17`) + `increment2` (`3/3`) on `audit-staging`; full `2x` runs enforced in CI `postgres:18` |
| **Performance Laboratory (`23,172` Post-Opt Reqs)** | Stepped `10 -> 25 -> 50 -> 100 -> 150` VU mixed workload + `50`-way idempotency storm + `30`-way bed `NOWAIT` race on isolated PG 18.6 under `hims_app`                                                                                                                                                                                                                                                                                                                                                                         | `npm run perf:local` ([PERFORMANCE_LAB_REPORT.md](docs/performance/PERFORMANCE_LAB_REPORT.md))                              | **PASS (`0.00%` `5xx`, `50`-VU `p99` `264.64ms` down from `1,195ms`)** — Post-load invariants, privileges & `6,962` audit records verified |
| **Migrations, Catalog & Privileges**                | `migrate deploy` (`16` migrations), `16` verified indexes, `19` CHECKs, `21` sequences (`headroom > currentYear`), `AuditExport`/`AuditChainState` non-mutation guards, `4` `SECURITY DEFINER` helpers, `3` `AuditLog` triggers, and closed-world `hims_app` / `hims_audit_reader` matrix | `npx prisma migrate deploy && npm run verify:pg-objects && npm run verify:privileges` | **PASS (`PG_OBJECTS OK`, `PRIVILEGES OK`)** — Verified on `audit-staging` (`16`), restore-drill (`12->16`), & `production` (`16`) |
| **DB Invariants & `5k` Scale Check**                | `occupiedBeds == activeAdmissions`, bill sum + refund recomputation, `AuditLog` DB SHA-256 trigger hash-chain verification (`verify:invariants`), `5,000`-row multi-page export (`< 4 MB`, `verifyPageSet`, `audit:verify:exports`) | `npm run verify:invariants && npm run verify:audit-scale` | **PASS (`INVARIANTS OK`)** — Verified on `audit-staging` (`229` bills, `828` trigger hashes) & `production` (`32` trigger hashes, `8` checkpoints) |
| **Playwright Chromium E2E, Responsive & WCAG**      | Automated `tests/e2e/verify_browser_e2e.py` (`npm run test:e2e:browser`) against built `next start` under `hims_app`: unauth redirect, keyboard `Tab`/`Escape`, `375px`/`768px`/`1280px` overflow & mobile drawer across all routes, WCAG contrast (`canvas` CSS color engine) & label checks, `0` `/api/auth/me` loops, 3-role journey (`RECEPTION` -> `DOCTOR` -> `ADMIN` refund & discharge), WebCrypto audit verify | `npm run test:e2e:browser` ([verify_browser_e2e.py](tests/e2e/verify_browser_e2e.py)) | **PASS (`0` console/page/`5xx` errors)** — Executed locally & enforced in CI `browser-verify` |
| **GitHub Actions CI**                               | Five-job pipeline (`verify` on Node `22` incl. `npm run audit:deps` + `pg-verify` with `postgres:18`, `prisma migrate diff`, 2x consecutive `test:pg`, `audit:verify:exports`, & signed/unsigned audit drill + `browser-verify` running Chromium E2E against `hims_app` + `main`-only conditional `release` migrate gate + nightly `pg-staging`) | [.github/workflows/ci.yml](.github/workflows/ci.yml) | **Verified in GitHub Actions on `main` pushes/PRs** (`postgres:18` service + Playwright Chromium + fail-closed allowlist) |
| **Live 8-Step E2E Script**                          | Full patient registration -> discharge -> override API walkthrough                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `BASE_URL=... npm run verify:e2e` ([verify-live-workflow.ts](scripts/verify-live-workflow.ts))                              | **Staging HTTP passes**; production re-verification runs after Gate 5 additive migration & deploy                                          |

---

## 14. Developer Guide: Setup, Commands & Troubleshooting

### Prerequisites

- **Node.js `22.x`** (`npm` bundled; CI runs Node `22`, Vercel project targets Node `26.x`)
- **PostgreSQL `16+`** (Docker Desktop for included `postgres:16-alpine`, or managed Neon Postgres)

### Local Installation & Setup

1. **Clone and install:**
   ```bash
   git clone https://github.com/HarshkumarG007/HIMSS.git
   cd HIMSS
   npm install
   ```
2. **Create `.env` from template:**
   ```bash
   cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
   ```
   Set variables in `.env` (never commit `.env`):
   - `DATABASE_URL`: PostgreSQL connection string (`postgresql://hims:hims_local_dev@localhost:55432/hims_db?schema=public` for Docker Compose)
   - `AUTH_SECRET`: strong random string (`>= 32` characters recommended; minimum `16` enforced)
   - `DEFAULT_TAX_RATE_BPS`: integer basis points (`500` = `5.00%`)
3. **Start PostgreSQL, apply migrations, and seed synthetic demo records:**
   ```bash
   docker compose up -d
   npx prisma generate
   npx prisma migrate deploy
   npm run verify:pg-objects
   npx prisma db seed
   ```
4. **Run dev server and verification suite:**
   ```bash
   npm run dev                   # http://localhost:3000
   npm run typecheck             # tsc --noEmit
   npm run lint                  # eslint
   npm test                      # 28 files / 145 unit & integration tests
   npm run audit:deps            # Fail-closed expiring npm audit allowlist gate
   npm run test:pg               # 8 suites / 51 real PostgreSQL tests (use direct non-pooler PG_TEST_DATABASE_URL)
   npm run test:e2e:browser      # Playwright Chromium E2E, responsive (375/768/1280) & WCAG suite against built server
   npm run verify:invariants     # Verify live DB bed & bill consistency
   npm run build                 # prisma generate && next build
   ```

### Exact `package.json` Scripts Reference

| Command                                             | Purpose                                                                                                                            | Safety Note                                                                                                                             |
| :-------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev` / `start`                             | Start local development or compiled production server                                                                              | Expects `.env` PostgreSQL running                                                                                                       |
| `npm run build` / `build:webpack`                   | Generate Prisma Client and compile Next.js (`--webpack` for Windows)                                                               | Use `build:webpack` if Windows NTFS symlink permissions block Turbopack                                                                 |
| `npm run typecheck` / `lint` / `test`               | Run TypeScript check, ESLint, and `vitest run` (`test:watch` for dev)                                                              | Safe offline (`test` uses Prisma mocks)                                                                                                 |
| `npm run test:pg`                                   | Run `8` real-PostgreSQL concurrency, Increment 2, Sprint 1, Batch 1, security, idempotency, privilege & DTO suites (`51` tests)    | Mutates synthetic test records; target only isolated staging/test DB                                                                    |
| `npm run test:e2e:browser`                          | Run Playwright Chromium E2E, responsive (`375`/`768`/`1280`), WCAG contrast & Increment 2 refund flow (`verify_browser_e2e.py`)   | Requires built app listening on `BASE_URL` (e.g., `http://127.0.0.1:3100`); automated in CI `browser-verify`                           |
| `npm run verify:pg-objects`                         | Verify partial unique indexes, security/query/Batch-1 indexes, CHECKs, sequences, helpers & triggers                              | Read-only check against `DATABASE_URL`                                                                                                  |
| `npm run db:privileges:apply` / `verify:privileges` | Enforce and assert `16`-table least-privilege matrix (`hims_app`, `hims_audit_reader`, `PUBLIC`) + `SECURITY DEFINER` helpers      | Execute `db:privileges:apply` as owner (`MIGRATION_DATABASE_URL`)                                                                       |
| `npm run audit:export` / `audit:verify` / `audit:verify:exports` | Export signed SHA-256 JSONL via `hims_audit_reader`, offline-verify bundles, and reconcile `AuditExport` checkpoints | Offline verification fails closed on unsigned manifests unless `--allow-unsigned` is passed |
| `npm run verify:audit-scale`                        | Seed `5,000` synthetic `AuditLog` rows, export at `2,000`-row cap (`< 4 MB`), and run `verifyPageSet` | Refuses production URLs automatically; cleans up synthetic rows post-check |
| `scripts/cutover.sh`                                | Codified production cutover script (confirmation -> preflight -> owner `migrate deploy` -> `migrate diff` -> objects/privileges/invariants -> `/api/health`) | Requires direct non-pooler `MIGRATION_DATABASE_URL` |
| `npm run audit:deps`                                | Validate runtime dependencies against expiring allowlist ([audit-allowlist.json](audit-allowlist.json))                            | Fails closed on critical, unallowlisted high, expired entries, or offline error                                                        |
| `npm run perf:local` / `perf:run`                   | Run reproducible stepped concurrency workload (`10 -> 150` VUs) + `50`-way payment / `30`-way bed contention storms + PG telemetry | `perf:run` refuses production URLs automatically                                                                                        |
| `npm run verify:invariants`                         | Check all DB beds vs admissions & recompute every bill ([check-invariants.ts](scripts/check-invariants.ts))                        | Read-only check against `DATABASE_URL`                                                                                                  |
| `npm run verify:e2e`                                | Run 8-step workflow & override test against `BASE_URL` ([verify-live-workflow.ts](scripts/verify-live-workflow.ts))                | Creates synthetic records in target DB                                                                                                  |
| `npm run db:reset-demo`                             | Wipe tables inside single TX and re-seed baseline ([reset-demo.ts](scripts/reset-demo.ts))                                         | **DESTRUCTIVE:** Requires `ALLOW_DEMO_RESET="true"`, blocks `NODE_ENV=production`, and requires `CONFIRM_DB_HOST=<host>` for remote DBs |

### Troubleshooting

- **Port `5432` conflict locally:** [docker-compose.yml](docker-compose.yml) binds container Postgres to host port **`55432`** so host Windows Postgres services on `5432`/`5433` do not collide.
- **Cold `/api/health` `503 DB_UNAVAILABLE`:** Neon serverless computes scale to zero when idle; the first request can hit wake-up timeout before subsequent calls return `200 OK`.
- **Turbopack `os error 5` on Windows:** Run `npm run build:webpack` locally instead of `npm run build` ([ADR-009](docs/decisions.md#L82-L86)).

---

## 15. CI/CD, Deployment & Environments

```mermaid
flowchart LR
    Local["Local Branch / PR"] --> CI["GitHub Actions (.github/workflows/ci.yml)<br/>verify: typecheck · lint · vitest (145) · build · audit:deps<br/>pg-verify: postgres:18 -> migrate -> diff -> privileges · objects -> 2x test:pg (51) -> audit verify -> invariants<br/>browser-verify: postgres:18 -> hims_app -> build -> Playwright Chromium E2E + responsive + WCAG -> invariants<br/>release (main): conditional MIGRATION_DATABASE_URL cutover<br/>pg-staging (nightly/dispatch): non-blocking Neon compatibility + verify:audit-scale"]
    CI -->|"Isolated QA"| Staging["Neon audit-staging (br-wild-block-av7xfwnw)<br/>EXPLAIN · Concurrency · Headless Chrome · CI Drills"]
    CI -->|"Snapshot -> Migrate DB -> Push main"| ProdDB["Neon production (br-snowy-mountain-avv99u0g)<br/>Additive prisma migrate deploy BEFORE push"]
    ProdDB -->|"Vercel Auto-Deploy"| Vercel["Vercel himss-portal (iad1 / Node 26.x)<br/>https://himss-portal.vercel.app"]
```

- **Vercel Production (`himss-portal`):** Configured with automatic Git production deployment on `main` (`Option A`), co-located in `us-east-1` (`iad1`) alongside Neon (`aws-us-east-1`). Because `npm run build` runs `prisma generate && next build` (not `prisma migrate deploy`) — and runtime `hims_app` intentionally holds zero DDL privileges (`ADR-018`) — additive Production Neon migrations (`neondb_owner`) must execute **before** pushing schema-dependent commits to `main`. _(CI Operational Note: `.github/workflows/ci.yml` verifies `prisma migrate deploy`, `migrate status`, `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`, and `verify:pg-objects` against clean `postgres:18` containers, and includes a `main`-only `release` job that runs `migrate deploy`, `verify:pg-objects`, and `verify:privileges` whenever `MIGRATION_DATABASE_URL` is configured in the `production` GitHub environment; pending automated prod-drift secrets, releases run an explicit owner `migrate deploy` + `verify:privileges` + `verify:pg-objects` pre-push gate.)_
- **Safety Boundaries:** `reset-demo.ts` uses `assertSafeDemoReset` ([db-safety.ts](src/lib/db-safety.ts)) plus transaction-local `SET LOCAL hims.allow_audit_purge = 'on'`; schema migrations are strictly additive (`prisma migrate deploy`, never `migrate reset` on Neon production).

---

## 16. Repository Structure & Documentation Map

```text
HIMSS/
├── .github/workflows/ci.yml      # GitHub Actions CI: verify (Node 22 + audit:deps), pg-verify (postgres:18), release (main)
├── .env.example                  # Placeholder env template only (no real secrets)
├── audit-allowlist.json          # Expiring GHSA dependency allowlist enforced by npm run audit:deps
├── docker-compose.yml            # Local postgres:16-alpine container on port 55432
├── next.config.ts                # Centralized CSP & HTTP security headers
├── package.json                  # Exact scripts & runtime/dev dependencies
├── prisma.config.ts              # Prisma 7 CLI datasource & migration/seed config
├── prisma/
│   ├── schema.prisma             # 17 models, 11 enums, relations, & indexes (prisma-client CJS)
│   ├── migrations/               # 16 additive SQL migrations (indexes, CHECKs, triggers, NFKC, perf, idempotency, privilege guard, sequences, Batch 1, R4 reader grant, PaymentKind, serialized & non-rewinding AuditLog SHA-256 chain trigger)
│   ├── sql/                      # Idempotent PostgreSQL privilege-separation & emergency rollback SQL scripts
│   ├── seed-data.ts / seed.ts    # Idempotent synthetic hospital seed baseline
├── scripts/                      # cutover.sh, cleanup-browser-e2e.ts, check-invariants.ts, check-patient-duplicates.ts, check-audit-allowlist.ts, reset-demo.ts, verify-live-workflow.ts, verify-pg-objects.ts, apply-privilege-separation.ts, verify-privileges.ts, export-audit-logs.ts, verify-audit-export.ts, verify-audit-exports.ts, verify-audit-scale.ts, perf-lab.ts, run-local-perf-harness.ts, vercel-ignore-build.sh
├── tests/
│   ├── e2e/                      # Playwright Chromium E2E, responsive (375/768/1280) & WCAG verification (verify_browser_e2e.py)
│   ├── unit/ & integration/      # 23 unit + 5 mocked integration suites (145 tests total)
│   ├── perf/                     # Grafana k6 load & contention script (himss-load.k6.js)
│   └── pg/                       # 8 unmocked PostgreSQL suites (51 tests) + helper
├── docs/
│   ├── screenshots/01..07_*.png  # 7 live high-DPI showcase screenshots (docs/screenshots/)
│   ├── finance/                  # PAYMENT_IDEMPOTENCY.md consistency specification (Milestone 01)
│   ├── security/                 # DATABASE_PRIVILEGE_SEPARATION.md, POSTGRES_PERMISSION_MATRIX.md, AUDIT_EXPORT_VERIFICATION.md
│   ├── operations/               # DISASTER_RECOVERY.md executed Neon snapshot restoration & RTO/RPO runbook
│   ├── performance/              # PERFORMANCE_LAB_REPORT.md empirical 10->150 VU benchmark & bottleneck analysis
│   ├── interview/                # ARCHITECTURE_INTERVIEW_GUIDE.md 50 source-backed engineering Q&As
│   ├── audit/01..14_*.md         # Complete audit trail: Stage A-D (01-11), G0 Baseline (12), E1 Recovery (13), Gate 4 (14)
│   ├── api.md / openapi.yaml     # 41-operation REST contract & OpenAPI 3.0.3 spec
│   ├── postman_collection.json   # 21-request Postman collection
│   ├── PRD.md / architecture.md  # Product requirements & baseline architecture notes
│   ├── database.md / security.md # Early planning baseline (historical; see Sec 6-8 for live state)
│   └── decisions.md / task.md / submission.md / rules.md / testing.md / deployment.md / design.md / memory.md
└── src/
    ├── proxy.ts                  # Edge dashboard JWT gate & mutating API origin/Sec-Fetch-Site guard
    ├── generated/prisma/         # Generated Prisma 7 CJS client (gitignored; compiled by prisma generate)
    ├── lib/                      # 22 utilities (auth, prisma-factory, rbac, rate-limit, patient-identity, db-locks, money, ist, uhid, ...)
    ├── validators/               # 9 Zod 4.6.7 .strict() request schemas & pagination parser
    ├── services/                 # 9 domain services owning transactions, assertPermission, & row locks
    ├── components/               # 9 UI components (AppShell, BedPickerBoard, ConfirmModal, DashboardAuthProvider, LoginForm, ...)
    └── app/                      # 16 pages (/, /login, 14 dashboard views), icon.svg, & 31 API route files (47 handlers)
```

_Documentation Sync Note:_ Early milestone documents ([docs/security.md](docs/security.md), [docs/database.md](docs/database.md)) record initial MVP assumptions; `src/`, `prisma/`, `README.md`, and [docs/audit/11_REMEDIATION_VERIFICATION_AND_RELEASE_EVIDENCE.md](docs/audit/11_REMEDIATION_VERIFICATION_AND_RELEASE_EVIDENCE.md)–[14_GATE4_BROWSER_WCAG_DEPENDENCY_AND_RELEASE_READINESS.md](docs/audit/14_GATE4_BROWSER_WCAG_DEPENDENCY_AND_RELEASE_READINESS.md) reflect the live system.

---

## 17. Demo Walkthrough, Known Limitations & Enterprise Roadmap

### Synthetic Demo Provisioning (No Hardcoded Passwords in Code)

`prisma/seed-data.ts` reads explicit `>=10`-character passwords from environment variables (`DEMO_ADMIN_PASSWORD`, `DEMO_RECEPTION_PASSWORD`, `DEMO_DOCTOR_PASSWORD`) and generates random 24-byte passwords locally when unset; in `NODE_ENV=production` it fails closed unless `ALLOW_DEMO_SEED_PASSWORDS=true` is also set.

| Role          | Email                 | Password Source Env Var     | Intended Demonstration Path                                                               |
| :------------ | :-------------------- | :-------------------------- | :---------------------------------------------------------------------------------------- |
| **Admin**     | `admin@hims.demo`     | `DEMO_ADMIN_PASSWORD`       | Users/doctors/wards management, `AuditLog` inspection, `>=10`-char dues override, MFA     |
| **Reception** | `reception@hims.demo` | `DEMO_RECEPTION_PASSWORD`   | Patient registration, OPD booking, IPD admission, billing/payments, settled discharge     |
| **Doctor 1**  | `dr.sharma@hims.demo` | `DEMO_DOCTOR_PASSWORD`      | Assigned OPD queue, locked consultations/prescriptions, horizontal inpatient isolation    |
| **Doctor 2**  | `dr.iyer@hims.demo`   | `DEMO_DOCTOR_PASSWORD`      | Cardiology specialist account to verify cross-doctor isolation (`403` / empty peer lists) |

Follow the 10-screen step-by-step demonstration script in [docs/submission.md](docs/submission.md).

### Remaining Portfolio & Enterprise Readiness Roadmap

1. **Walkthrough Video:** A silent `1m54s` `1280×800` captioned MP4 recording is saved at [docs/walkthrough/himss-demo-walkthrough.mp4](docs/walkthrough/himss-demo-walkthrough.mp4) (with [`.srt` subtitles](docs/walkthrough/himss-demo-walkthrough.srt)); optionally record personal voiceover narration and paste the hosted link into [docs/submission.md](docs/submission.md).
2. **Enterprise Assistive & Governance Sign-Off (Before Non-Synthetic Clinical Use):** Tracked in [docs/compliance/ENTERPRISE_READINESS_CHECKLIST.md](docs/compliance/ENTERPRISE_READINESS_CHECKLIST.md) — manual screen-reader assistive verification (NVDA/JAWS/VoiceOver), upstream resolution of dev-only CLI advisory `effect <= 3.22.0` (`GHSA-7589-6fvf-x4pw`), OpenTelemetry + external `180`-day CERT-In SIEM log export, scheduled Neon PITR restore drills, private Vercel/Neon IAM boundaries, and formal `DPDP Act 2023` legal/DPO sign-off.

---

## 18. Contributing, License & Author

### Contributing

1. Review [docs/rules.md](docs/rules.md) — keep REST handlers thin (`auth -> Zod -> service`), use `withTransaction` + integer paise math, never touch non-synthetic PII, and accompany changes with Vitest regression tests.
2. Verify changes locally (`npm run typecheck && npm run lint && npm test && npm run verify:invariants`) against local Docker Postgres (`docker compose up -d`) — never run `db:reset-demo` or destructive tests on production databases.

### License

Licensed under the [MIT License](LICENSE) — Copyright (c) 2026 Harsh Kumar Gupta (`HarshkumarG007`).

### Author & Related Systems

Built by **Harsh Kumar Gupta** (_Varanasi, India_) — Full-Stack & AI/ML Systems Engineer with interdisciplinary background in **Clinical Pharmacy (`D.Pharm`, BTEUP)**, **B.Sc. (PCM)**, and **MCA**.

- **Portfolio:** [harsh-lab-one.vercel.app](https://harsh-lab-one.vercel.app/) · **LinkedIn:** [linkedin.com/in/harshkumarg](https://www.linkedin.com/in/harshkumarg/) · **GitHub:** [github.com/HarshkumarG007](https://github.com/HarshkumarG007)
- **Verified Badges:** [Google Specializations (`11` Credly Badges)](https://www.credly.com/users/harshkumarg) · [IBM SkillsBuild Faculty & AI/ML (`8` Badges)](https://www.credly.com/users/harsh-kumar-gupta.03963a54/badges/credly) · [HackerRank SQL (`FB125F190852`)](https://www.hackerrank.com/certificates/fb125f190852)
- **Related Repositories:** [SlowLight](https://github.com/HarshkumarG007/SlowLight) · [PRERNA](https://github.com/HarshkumarG007/PRERNA) · [Aegis](https://github.com/HarshkumarG007/Aegis) · [COGNIGUARD](https://github.com/HarshkumarG007/COGNIGUARD) · [DocuParseAi](https://github.com/HarshkumarG007/DocuParseAi)
