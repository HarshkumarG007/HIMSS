# HIMSS Portal — Hospital Information & Management System

> **A full-stack, transaction-safe clinical operations platform connecting patient registration, OPD scheduling, consultations, IPD bed allocation, integer-paise billing, and audited discharge workflows.**

[![Live App](https://img.shields.io/badge/Live_Deployment-himss--portal.vercel.app-0F766E?style=for-the-badge)](https://himss-portal.vercel.app)
[![CI](https://github.com/HarshkumarG007/HIMSS/actions/workflows/ci.yml/badge.svg)](https://github.com/HarshkumarG007/HIMSS/actions/workflows/ci.yml)
[![Next.js](https://img.shields.io/badge/Next.js-16.5-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/Neon_PostgreSQL-Prisma_6-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://neon.tech/)
[![Tests](https://img.shields.io/badge/Vitest-12_Files_%C2%B7_71_Tests-15803D?style=for-the-badge)](docs/submission.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-slate?style=for-the-badge)](LICENSE)

- **Live Application:** https://himss-portal.vercel.app
- **Source Repository:** https://github.com/HarshkumarG007/HIMSS
- **Author:** **Harsh Kumar Gupta** · [Portfolio (`HARSH-LAB`)](https://harsh-lab-one.vercel.app/) · [LinkedIn](https://www.linkedin.com/in/harshkumarg/) · [GitHub](https://github.com/HarshkumarG007) · [Credly](https://www.credly.com/users/harshkumarg) · [IBM Credly Wallet](https://www.credly.com/users/harsh-kumar-gupta.03963a54/badges/credly)
- **Walkthrough & API Specs:** [Interactive Walkthrough Guide](docs/submission.md) · [API Reference](docs/api.md) · [OpenAPI 3.0.3](docs/openapi.yaml) · [Postman Collection](docs/postman_collection.json)
- **Security Audit Reports:** [Executive Security Audit](docs/audit/01_EXECUTIVE_SECURITY_AUDIT_REPORT.md) · [Risk Register (`R-01`–`R-12`)](docs/audit/05_VULNERABILITY_AND_RISK_REGISTER.md) · [Remediation & Verification Evidence](docs/audit/11_REMEDIATION_VERIFICATION_AND_RELEASE_EVIDENCE.md)

> **Synthetic Data & Deployment Notice:** All patient profiles, clinical notes, bills, and user accounts (`@hims.demo`) in this showcase are synthetic demonstration records. Never enter real personal health information (PHI/PII) or use this environment for clinical decisions. HIMSS Portal is a **deployed, security-hardened evaluation application** with documented enterprise-readiness follow-ups listed in [Section 8](#8-verified-status--enterprise-readiness-roadmap) before real patient onboarding.

---

## Table of Contents
1. [Executive Overview](#1-executive-overview)
2. [System Architecture (ASCII Blueprints)](#2-system-architecture-ascii-blueprints)
3. [Phase, Feature & Module Flows (Mermaid Diagrams)](#3-phase-feature--module-flows-mermaid-diagrams)
4. [Step-by-Step Build Journey, Real Challenges & Proof](#4-step-by-step-build-journey-real-challenges--proof)
5. [Engineering Decision Journal (What · Why · How · When · For)](#5-engineering-decision-journal-what--why--how--when--for)
6. [Repository Tree & Plain-English Guide for Non-Technical Readers](#6-repository-tree--plain-english-guide-for-non-technical-readers)
7. [Demo Credentials & Live Walkthrough](#7-demo-credentials--live-walkthrough)
8. [Verified Status & Enterprise Readiness Roadmap](#8-verified-status--enterprise-readiness-roadmap)
9. [Local Setup, Tests & Invariant Verification](#9-local-setup-tests--invariant-verification)
10. [About the Author](#10-about-the-author)

---

## 1. Executive Overview

Hospital workflows break down in the hand-offs between departments: duplicate patient charts under differently formatted phone numbers, double-booked physician slots, two inpatient admissions colliding on the same bed under concurrent requests, IEEE-754 floating-point drift on tax/discounts, unauthorized cross-doctor inpatient snooping, or patients discharged with unpaid dues or un-released beds.

**HIMSS Portal** eliminates those failure modes by anchoring every clinical and financial event to a single **PostgreSQL-backed patient spine** (`Patient` -> `Appointment` -> `Consultation` -> `Admission` -> `Bed` -> `Bill` -> `Payment` -> `Discharge`) enforced simultaneously in TypeScript transactional domain services and PostgreSQL constraints, row locks, triggers, and partial unique indexes.

### Core Engineering Guarantees
- **Non-Blocking Concurrency Safety:** Enforced via PostgreSQL **partial unique indexes** (`WHERE status <> 'CANCELLED'` / `WHERE status = 'ADMITTED'`), canonical `Bill -> Admission -> Bed` **`SELECT ... FOR UPDATE`** ordering ([db-locks.ts](src/lib/db-locks.ts)), and non-blocking **`FOR UPDATE NOWAIT` + atomic compare-and-set (`UPDATE ... WHERE status = 'AVAILABLE'`)** so 8-way bed allocation bursts resolve deterministically (`1`× `201`, `7`× `409`, `0`× `500`).
- **Exact Integer-Paise Accounting & SQL Backstops:** Monetary fields use integer paise (`100 paise = ₹1.00`), string decimal parsing (`rupeesToPaise`, `percentToBps`), integer half-up GST rounding ([money.ts](src/lib/money.ts)), `12` PostgreSQL `CHECK` constraints ([20261216000000_financial_check_constraints](prisma/migrations/20261216000000_financial_check_constraints/migration.sql)), and pre-write subtotal validation (`422 DISCOUNT_EXCEEDS_SUBTOTAL`).
- **Clinical Privacy & Hardened Auth Boundaries:** `bcryptjs` hashing, `HttpOnly` signed `8h` JWT cookies with `iss`/`aud`/`ver` claims ([auth.ts](src/lib/auth.ts)), immediate server-side **`sessionVersion` revocation** on logout/password/role/status changes, PostgreSQL sliding-window login throttling (`429 Retry-After`), strict **`Origin` + `Sec-Fetch-Site` + `Referer`** CSRF protection ([proxy.ts](src/proxy.ts)), `Content-Security-Policy` (`frame-ancestors 'none'`, [next.config.ts](next.config.ts)), safe post-login redirect validation ([redirect.ts](src/lib/redirect.ts)), `RECEPTION` consultation redaction (`{ redacted: true }`), and **strict `DOCTOR` isolation** (`403` on uninvolved patients/admissions/bills; shared profiles filter peer consultations & hide billing).
- **Tamper-Resistant Audit Logging & IST Determinism:** PostgreSQL trigger **`trg_audit_log_immutable`** ([20261216100000_auth_audit_security_hardening](prisma/migrations/20261216100000_auth_audit_security_hardening/migration.sql)) blocks `UPDATE` and `DELETE` on `"AuditLog"`, recording auth failures, user changes, bed state edits, admissions, consultations, payments, bill mutations, and dues-override discharges—all anchored to `Asia/Kolkata` (`IST`) date logic ([ist.ts](src/lib/ist.ts)).

---

## 2. System Architecture (ASCII Blueprints)

### 2.1 High-Level Modular Monolith Architecture

```text
+-----------------------------------------------------------------------------------+
|                        CLIENT BROWSER (Desktop / Tablet / Mobile)                 |
|  - Responsive AppShell (Role-aware Sidebar + Tablet Rail + Mobile Drawer)         |
|  - Clinical UX: BedPickerBoard, JourneyRail, StatusBadge Icons, SkeletonTable     |
|  - Accessibility: Skip Link, htmlFor/id Bindings, role="alert", ConfirmModals    |
+-----------------------------------------+-----------------------------------------+
                                          | HTTPS + HttpOnly/SameSite=Lax Cookie
                                          | + CSP / HSTS / XFO: DENY / nosniff
                                          v
+-----------------------------------------------------------------------------------+
|                    EDGE / PROXY & SECURITY BOUNDARY (src/proxy.ts)                |
|  1. Page Routes: Verifies HS256 JWT (iss/aud) -> 307 /login?next=... (sanitized) |
|  2. Mutating /api/* (POST/PATCH/DELETE): Enforces Origin match, rejects           |
|     Sec-Fetch-Site: cross-site and mismatched Referer -> 403 FORBIDDEN_ORIGIN     |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|                NEXT.JS 16 APP ROUTER API ADAPTERS (src/app/api/**)                |
|  [28 Route Files / 38 Handlers] -> requireAuth/Role() -> Zod 4.6.7 .strict()      |
|  -> parseListPagination (limit<=100) -> Domain Service -> no-store JSON / Error   |
+-----------------------------------------+-----------------------------------------+
                                          |
        +---------------------------------+---------------------------------+
        v                                 v                                 v
+-----------------------+   +---------------------------+   +-----------------------+
|  Pure Domain Helpers  |   |   Transactional Services  |   |   Validation Layer    |
|     (src/lib/*)       |   |     (src/services/*)      |   |   (src/validators/*)  |
| - auth.ts (iss/aud/v) |   | - patient-service.ts      |   | - patient.ts          |
| - rate-limit.ts (429) |   | - appointment-service.ts  |   | - appointment.ts      |
| - redirect.ts (next)  |   | - consultation-service.ts |   | - consultation.ts     |
| - rbac.ts (Matrix)    |   | - ward-admission-svc.ts   |   | - ward-bed.ts         |
| - db-locks.ts (NOWAIT)|   | - billing-service.ts      |   | - billing.ts          |
| - db-safety.ts (Guard)|   | - discharge-service.ts    |   | - discharge.ts        |
| - money.ts / ist.ts   |   | - dashboard / user / doc  |   | - auth / doctor / cmn |
+-----------------------+   +-------------+-------------+   +-----------------------+
                                          |
                                          | Prisma Client 6 + withTransaction()
                                          | (maxWait: 10s, timeout: 20s)
                                          v
+-----------------------------------------------------------------------------------+
|                    NEON SERVERLESS POSTGRESQL (aws-us-east-1)                     |
|  - Foreign Keys (RESTRICT/CASCADE) + Atomic Counters (UhidCounter, BillCounter)   |
|  - 3 Partial Unique Indexes (Slot Exclusion, Active Bed Lock, Single Active Admit)|
|  - 12 Financial/Discharge CHECK Constraints + LoginAttempt Sliding-Window Table   |
|  - Append-Only AuditLog protected by trg_audit_log_immutable PostgreSQL Trigger   |
+-----------------------------------------------------------------------------------+
```

### 2.2 Per-Request Security, Revocation & Error Mapping Pipeline

```text
Incoming Request
   |
   +--> [1] Mutating /api/* CSRF Guard (src/proxy.ts)
   |        |-- Host/Origin mismatch, Sec-Fetch-Site=cross-site, or cross Referer --> 403 FORBIDDEN_ORIGIN
   |
   +--> [2] Auth & Throttle Gate
   |        |-- /api/auth/login: 5 failures / 10m per (ip, email) --> 429 RATE_LIMITED (Retry-After)
   |        |-- Protected endpoints: JWT signature/iss/aud valid, User.active === true,
   |            and payload.ver === User.sessionVersion in DB? --(No)--> 401 UNAUTHORIZED
   |
   +--> [3] RBAC & Horizontal Isolation Check
   |        |-- Role permitted & Doctor owns resource/patient? ----(No)--> 403 FORBIDDEN
   |
   +--> [4] Strict Input & Pagination Validation
   |        |-- Zod 4.6.7 .strict() parse (reject unknown keys) --(No)--> 400 VALIDATION_ERROR
   |
   +--> [5] Transactional Domain Service + PostgreSQL Constraints
            |-- Bed NOWAIT contended / Slot taken / Dues unpaid --> 409 CONFLICT
            |-- Discount > subtotal / Overpayment / SQL P2004   --> 422 UNPROCESSABLE_ENTITY
            +-- Committed Atomically + AuditLog appended -------> 200 OK / 201 CREATED
```

### 2.3 Delivery & Hardening Evolution

```text
[Phase 1: Schema & Invariants] ---> 3 partial unique indexes + integer paise + AuditLog
         |
         v
[Phase 2: Auth & Core Clinical] --> bcryptjs + jose JWT + RBAC + 9 services + 28 API route files
         |
         v
[Phase 3: UI & Clinical UX] ------> Responsive shell + BedPickerBoard + JourneyRail + StatusBadges
         |
         v
[Phase 4: Batches A–C Hardening]--> 12 SQL CHECKs + canonical Bill->Admission->Bed row locks + db-safety
         |
         v
[Phase 5: Audit & Stage D] -------> Black/White/Grey-Box + Neon staging stress tests (R-01..R-12):
                                    Doctor isolation, sessionVersion, 429 throttle, immutable SQL trigger,
                                    NOWAIT bed burst fix, CSP/CSRF, Zod 4.6.7, GitHub CI & 71 Vitest tests
```

---

## 3. Phase, Feature & Module Flows (Mermaid Diagrams)

### 3.1 Complete 8-Step Patient Journey Across Modules

```mermaid
flowchart LR
    S1["1. Registration (UHID + +91 Dedup)"] --> S2["2. OPD Booking (Slot Index Guard)"]
    S2 --> S3["3. Consultation (Doctor Lock + Audit)"]
    S3 --> S4["4. IPD Admission + Auto-Bill"]
    S4 --> S5["5. Bed Allocation (NOWAIT + CAS Lock)"]
    S5 --> S6["6. Itemized Billing & Payments"]
    S6 --> S7["7. Discharge Gate (Dues / Admin Override)"]
    S7 --> S8["8. Bed Release & Timeline"]
```

### 3.2 Relational Database & Auth Security Schema (`prisma/schema.prisma`)

```mermaid
erDiagram
    User ||--o| Doctor : "links login"
    User ||--o{ AuditLog : "records governance"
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
    Patient ||--o{ Admission : "admitted in"
    Patient ||--o{ Bill : "billed"
    Doctor ||--o{ Appointment : "assigned"
    Doctor ||--o{ Consultation : "authors"
    Doctor ||--o{ Admission : "attends"
    Appointment ||--o| Consultation : "completes into"
    Consultation ||--o{ PrescriptionItem : "includes"
    Ward ||--o{ Bed : "contains"
    Bed ||--o{ Admission : "allocates"
    Admission ||--o| Bill : "auto-creates"
    Admission ||--o| Discharge : "closes via"
    Bill ||--o{ BillItem : "itemizes"
    Bill ||--o{ Payment : "settles via"
```

### 3.3 Appointment, Bed Allocation & Discharge State Machines

```mermaid
stateDiagram-v2
    direction LR
    [*] --> BOOKED
    BOOKED --> CONFIRMED: "Reception / Admin / Own Doctor"
    BOOKED --> CHECKED_IN: "Patient arrives"
    CONFIRMED --> CHECKED_IN: "Patient arrives"
    BOOKED --> CANCELLED: "Releases slot"
    CONFIRMED --> CANCELLED: "Releases slot"
    CHECKED_IN --> CANCELLED: "Releases slot"
    BOOKED --> COMPLETED: "Consultation saved"
    CONFIRMED --> COMPLETED: "Consultation saved"
    CHECKED_IN --> COMPLETED: "Consultation saved"
    COMPLETED --> [*]
    CANCELLED --> [*]
```

```mermaid
stateDiagram-v2
    direction LR
    [*] --> AVAILABLE
    AVAILABLE --> OCCUPIED: "NOWAIT + Single CAS Admission Lock"
    OCCUPIED --> AVAILABLE: "Discharge Transaction Only"
    AVAILABLE --> CLEANING: "Admin Only (Audited)"
    AVAILABLE --> MAINTENANCE: "Admin Only (Audited)"
    CLEANING --> AVAILABLE: "Admin Only (Audited)"
    MAINTENANCE --> AVAILABLE: "Admin Only (Audited)"
```

### 3.4 Atomic Discharge Gate & Admin Override Sequence

```mermaid
sequenceDiagram
    actor Staff as Reception / Admin
    participant API as POST /api/discharges
    participant Svc as discharge-service.ts
    participant DB as Neon PostgreSQL

    Staff->>API: Submit discharge summary & diagnosis
    API->>Svc: requireRole([ADMIN, RECEPTION]) + Zod .strict() parse
    Svc->>DB: Begin withTransaction
    Svc->>DB: Acquire Bill -> Admission -> Bed Row Locks (FOR UPDATE)
    alt Admission already DISCHARGED
        Svc-->>API: 409 ALREADY_DISCHARGED
    else Discharge timestamp invalid (< admissionAt or future)
        Svc-->>API: 422 DISCHARGE_BEFORE_ADMISSION
    else Outstanding balance > 0 AND no override flag
        Svc-->>API: 409 OUTSTANDING_DUES_BLOCKED
    else Outstanding balance > 0 AND role != ADMIN
        Svc-->>API: 403 FORBIDDEN
    else Balance == 0 OR (ADMIN + overrideReason >= 10 chars)
        Svc->>DB: Create Discharge + Update Admission=DISCHARGED + Bed=AVAILABLE
        opt Admin Override Used
            Svc->>DB: Insert AuditLog (DISCHARGE_DUES_OVERRIDE)
        end
        DB-->>Svc: Commit Transaction
        Svc-->>API: 201 Created (Bed Released)
    end
```

### 3.5 Role-Based Access, Doctor Isolation & Clinical Privacy Model

```mermaid
flowchart TD
    Auth["Signed 8h JWT (iss/aud) + DB Active & sessionVersion Check"] --> Role{User Role}
    Role -->|ADMIN| Adm["Full Access: Users, Doctors, Wards/Beds, Audited Dues Override, Immutable Audit Logs"]
    Role -->|RECEPTION| Rec["Front Desk: Patients, Appointments, Admissions, Bills/Payments, Zero-Dues Discharge"]
    Role -->|DOCTOR| Doc["Clinical Scope: Own Appointments, Record/Lock Consultations, Own Cared-For Patients & Admissions"]
    Rec -->|"GET /patients/[id] or /appointments"| Mask["Clinical Notes & Prescriptions Redacted ({ redacted: true })"]
    Doc -->|"Uninvolved Patient / Admission / Bill"| Deny["403 Forbidden (Zero Unrelated PHI or Bills)"]
    Doc -->|"Shared Patient Profile"| Filter["Own Consultations & Admissions Only; Peer Notes & All Bills Stripped"]
```

---

## 4. Step-by-Step Build Journey, Real Challenges & Proof

Rather than building static demo forms, every stage surfaced concrete production engineering bugs that were diagnosed empirically and covered by automated tests:

### Step 1 — Schema Modeling & Database-First Invariants
- **Challenge:** Relying solely on application `if (exists) throw` checks leaves race windows open when staff click **Book Appointment** or **Admit to Bed** concurrently.
- **Solution:** Wrote three PostgreSQL **partial unique indexes** directly inside [`prisma/migrations/20261215000000_init/migration.sql`](prisma/migrations/20261215000000_init/migration.sql#L430-L441) (`uniq_doctor_active_appointment_slot`, `uniq_active_admission_bed`, `uniq_active_admission_patient`) combined with an atomic compare-and-set update (`tx.bed.updateMany`) in [`src/services/ward-admission-service.ts`](src/services/ward-admission-service.ts).
- **Proof:** `10`-way concurrent appointment slot races return deterministic `1`× `201` / `9`× `409` on live Neon PostgreSQL.

### Step 2 — Cloud PostgreSQL (`Neon aws-us-east-1`) Transaction Latency Tuning
- **Challenge Faced:** After provisioning **Neon PostgreSQL**, live E2E runs hit an interactive transaction expiration inside `createAdmission` (`5302 ms` vs Prisma's default `5000 ms` limit) due to WAN round-trips.
- **Thought Process & Solution:** Auditing [`src/lib/prisma.ts`](src/lib/prisma.ts) and every service revealed two fixes: execute read validations (`patient`, `doctor`, and pre-check `bed` lookups) *before* opening a transaction connection, and standardize `withTransaction(fn, { maxWait: 10000, timeout: 20000 })`.
- **Proof:** End-to-end 8-step workflows complete consistently without single-call timeouts on Vercel + Neon.

### Step 3 — UTC vs IST (`Asia/Kolkata`) Date Drift on Serverless Deployments
- **Challenge Faced:** Cloud functions execute in **UTC**. Local midnight math shifts `"Today's Appointments"` between `00:00` and `05:30 IST` and skews Jan 1st UHID/Bill year sequences.
- **Solution:** Created [`src/lib/ist.ts`](src/lib/ist.ts) (`getIstYear`, `getIstDayRange`, `getIstTimeHHMM`, `computeStayDays`) and explicit `timeZone: "Asia/Kolkata"` formatters in [`src/lib/format.ts`](src/lib/format.ts).
- **Proof:** Verified in [`tests/unit/rbac-ist.test.ts`](tests/unit/rbac-ist.test.ts) using exact UTC/IST boundary instants (`2026-12-31T19:00:00.000Z` -> IST year `2027`).

### Step 4 — Integer-Paise Financial Engine & Additive SQL `CHECK` Constraints
- **Challenge Faced:** Floating-point money math drifts on percentage discounts and taxes, and application-only validation cannot stop raw SQL inconsistencies.
- **Solution:** Implemented pure integer-paise arithmetic and string decimal parsing (`rupeesToPaise`, `percentToBps`) in [`src/lib/money.ts`](src/lib/money.ts), auto-created primary bills inside `createAdmission` (`createBillInTx`), added [`20261216000000_financial_check_constraints`](prisma/migrations/20261216000000_financial_check_constraints/migration.sql) (`12` SQL `CHECK` constraints across `BillItem`, `Bill`, `Payment`, and `Discharge`), canonical `Bill -> Admission -> Bed` lock ordering ([`src/lib/db-locks.ts`](src/lib/db-locks.ts)), and [`scripts/check-invariants.ts`](scripts/check-invariants.ts).
- **Proof:** Raw SQL negative `Payment` (`-100`) and invalid `Bill.balancePaise` (`-500`) inserts fail at the PostgreSQL layer; `5`-way full-balance payment bursts settle once (`201=1`, `rejected=4`) and simultaneous item-add vs discharge serializes cleanly (`409`).

### Step 5 — Clinical Privacy Redaction, Locking & Clinical UX Polish
- **Challenge Faced:** Receptionists must manage registration, scheduling, admissions, and billing without reading confidential clinical notes, while clinicians need frictionless bed visual state and patient timelines.
- **Solution:** Masked clinical consultations (`{ id, createdAt, redacted: true }`) for `RECEPTION`, locked completed visits (`409 CONSULTATION_LOCKED`), built visual `BedPickerBoard`, `JourneyRail`, icon-paired `StatusBadge`, `ConfirmModal` (with Escape handling), `SkeletonTable` (`aria-busy="true"`), and guarded [`scripts/reset-demo.ts`](scripts/reset-demo.ts) via [`src/lib/db-safety.ts`](src/lib/db-safety.ts) (`ALLOW_DEMO_RESET="true"`, refuses `NODE_ENV=production`, requires matching `CONFIRM_DB_HOST`).
- **Proof:** Verified zero `passwordHash` leaks across route scans, guarded demo-reset refusal in [`tests/unit/db-safety.test.ts`](tests/unit/db-safety.test.ts), and `RECEPTION` redaction across Vitest integration suites.

### Step 6 — Enterprise Multi-Methodology Audit & Stage D Remediation (`R-01`–`R-12`)
Rather than treating passing build checks as proof of security, an independent **Black-Box, White-Box, Grey-Box, and real-PostgreSQL Concurrency Audit** was executed against an isolated Neon branch (`audit-staging` / `br-wild-block-av7xfwnw`) — uncovering **12 empirical findings (`R-01`–`R-12`)** that were then fixed in clean commits (`ca2a423`, `fa63d00`, `67ad5fd`, `4e8ea15`) and re-verified on `audit-staging`:

| Finding | What the Audit Caught | Root-Cause Fix Implemented | Verified Proof (Before -> After) |
| :--- | :--- | :--- | :--- |
| **`R-01` (HIGH)** | Uninvolved `DOCTOR` (`dr.sharma`) enumerated all doctors' admissions, read patient `phone`/`bill`, and saw Dr. Iyer's consultations on `/api/patients/[id]` | Scoped `patients`, `admissions`, `wards`, & `dashboard` services + SSR views strictly to cared-for patients (`attendingDoctorId` / `doctorId`); replaced `patient: true` DTOs (`ca2a423`) | Before: `200 OK` exposing peer clinical/financial data -> After: uninvolved requests **`403` / `0` rows**; shared patients strip peer notes & bills ([doctor-isolation.test.ts](tests/integration/doctor-isolation.test.ts)) |
| **`R-10` (HIGH)** | `8`-way parallel bed allocation burst returned `1`× `201`, `5`× `409`, and **`2`× `500 INTERNAL_ERROR`** (`P2028` > `20s` tx queue timeout behind `FOR UPDATE`) | Added non-blocking `lockBedNowait` (`FOR UPDATE NOWAIT` mapping SQLSTATE `55P03`) + single CAS bed update + `P2028 -> 409` (`fa63d00`) | Before: `2`× `500`s -> After on `audit-staging`: **`201=1`, `409=7`, `5xx=0`** ([concurrency-locks.test.ts](tests/integration/concurrency-locks.test.ts)) |
| **`R-12` (HIGH)** | `discountPaise > subtotalPaise` triggered SQL `CHECK` constraint `23514` returning **`500 INTERNAL_ERROR`** | Refactored `updateBillAdjustments` to pre-validate through `recalculateBillInTx` before DB write + mapped `P2004 -> 422` (`fa63d00`) | Before: `500` -> After: **`422 DISCOUNT_EXCEEDS_SUBTOTAL`** |
| **`R-11` (MED)** | Registering `+91-95xxxxxxxx` then `95xxxxxxxx` bypassed duplicate patient guard (`201`) | Added `normalizeCanonicalPhone` stripping `91`/`0` prefixes (`fa63d00`) | Before: `201 Created` -> After: **`409 DUPLICATE_PATIENT`** |
| **`R-02` (HIGH)** | Public `POST /api/auth/login` accepted unlimited brute-force guesses (`8/8` returned `401`) | Added PostgreSQL `LoginAttempt` sliding-window throttle (`5` fails / `10m` -> `5m` cooldown) returning `429 Retry-After` ([rate-limit.ts](src/lib/rate-limit.ts), `67ad5fd`) | Before: `8/8` `401` -> After: `5`× `401`, 6th **`429 Retry-After: 300`** ([rate-limit.test.ts](tests/unit/rate-limit.test.ts)) |
| **`R-03` (HIGH)** | `/login?next=//evil.example.com` bypassed `startsWith("/")` (`CWE-601` Open Redirect) | Created `getSafePostLoginPath` rejecting `//`, `/\`, `/api/*` ([redirect.ts](src/lib/redirect.ts), `67ad5fd`) | `//evil.example.com` -> `/dashboard` ([auth-validators.test.ts](tests/unit/auth-validators.test.ts)) |
| **`R-04` (HIGH)** | Captured `hims_session` cookie remained replayable (`200 OK`) for `12h` after logout | Added `User.sessionVersion`, `8h` TTL + `iss`/`aud` claims, atomic increment on logout/password/role/deactivation (`67ad5fd`) | Before: post-logout `/api/auth/me` `200` -> After: **`401 UNAUTHORIZED`** ([session-revocation.test.ts](tests/unit/session-revocation.test.ts)) |
| **`R-05` (HIGH)** | `npm audit --omit=dev` flagged `5 high` advisories (`zod <4.6.6` + `@prisma/config` transitive deps) | Upgraded **`zod` to `4.6.7`** (`0` critical runtime advisories); added CI critical gate + high report (`67ad5fd`) | Direct CVE **Fixed (`zod@4.6.7`)**; `4 high` transitive CLI advisories in `@prisma/config` documented for Prisma 7 |
| **`R-06` (MED)** | `proxy.ts` allowed missing-`Origin` with `Sec-Fetch-Site: cross-site`; CSP absent | Added `Sec-Fetch-Site: cross-site` & `Referer` host guards + `Content-Security-Policy` (`frame-ancestors 'none'`) (`67ad5fd`) | Cross-site & bad-Referer requests rejected **`403 FORBIDDEN_ORIGIN`** ([security-routes.test.ts](tests/integration/security-routes.test.ts)) |
| **`R-07` (MED)** | Raw SQL `UPDATE "AuditLog"` succeeded (`mutable=true`); auth/clinical/payment events unlogged | Added PostgreSQL `trg_audit_log_immutable` trigger + `LOGIN_*`, `CONSULTATION_COMPLETED`, `ADMISSION_CREATED`, `PAYMENT_RECORDED` (`67ad5fd`) | Before: SQL `UPDATE` succeeded -> After: **SQL `UPDATE` & `DELETE` rejected** on `audit-staging` |
| **`R-08` (MED)** | `ROLE_PERMISSIONS.DOCTOR` drifted from appointment status route; list GETs unbounded | Synced `appointments:status_own` + `parseListPagination` (`limit <= 100`) (`67ad5fd`) | Verified in [rbac-ist.test.ts](tests/unit/rbac-ist.test.ts) |
| **`R-09` (LOW)** | Split delete/seed tx in `reset-demo.ts`, no CI, missing `htmlFor`/skeletons/`role="alert"` | Single-tx `reset-demo.ts`, [.github/workflows/ci.yml](.github/workflows/ci.yml), `htmlFor`/`id`/`SkeletonTable`/`role="alert"` (`67ad5fd`, `4e8ea15`) | Automated static WCAG gate passes in [accessibility.test.ts](tests/unit/accessibility.test.ts); CI run [`49804300803`](https://github.com/HarshkumarG007/HIMSS/actions/runs/49804300803) green |

---

## 5. Engineering Decision Journal (What · Why · How · When · For)

Full history lives in [docs/decisions.md](docs/decisions.md). Architectural summary:

| ADR | What Was Decided | Why | How Implemented | When & For Whom | Trade-Off Accepted |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ADR-001** | Next.js 16 Modular Monolith | Avoid CORS/cookie split-repo drift while preserving clear layers | Thin Route Handlers (`api/*`) + transactional services (`services/*`) | Phase 1 — Velocity & Atomic Ops | UI & API deploy together; services remain portable |
| **ADR-002** | Partial Unique Indexes + CAS | Eliminate duplicate active slots/beds under parallel requests | SQL `WHERE` partial unique indexes + single `bed.updateMany` CAS | Phase 2 — Clinical Safety | PostgreSQL-specific constraints |
| **ADR-003** | Integer Paise + `recalculateBillInTx` + 12 `CHECK`s | Stop floating-point drift & invalid negative ledger states | Pure [money.ts](src/lib/money.ts) + pre-validated TX calc + SQL `CHECK`s | Phases 2–5 — Ledger Integrity | UI converts INR <-> paise at input boundaries |
| **ADR-004** | `ADMIN`/`RECEPTION`/`DOCTOR` + Clinical/Doctor Isolation | Separate admin governance, front-desk coordination, & doctor clinical confidentiality | `ROLE_PERMISSIONS` + Reception redaction + Doctor patient/admission/bill isolation | Phase 2 & Stage D (`R-01`) | Nurse/Lab roles kept out of MVP scope |
| **ADR-005** | Audited Dues Gate on Discharge | Prevent unapproved unpaid discharges while allowing traceable overrides | `409` block unless `ADMIN` + >=10 char reason logged in `AuditLog` | Phase 3 — Financial Governance | Requires explicit Admin role switch for overrides |
| **ADR-006** | `withTransaction` Cloud Timeout Budget | Prevent WAN round-trip timeouts on Neon (`>5s` default) | Pre-TX lookups + `{ maxWait: 10000, timeout: 20000 }` | Phase 4 — Cloud Reliability | Longer ceiling demands disciplined lock scope |
| **ADR-007** | Explicit `Asia/Kolkata` Date Helpers | Prevent UTC midnight shifts on KPIs & yearly UHID/Bill counters | [`src/lib/ist.ts`](src/lib/ist.ts) (`Intl.DateTimeFormat` + `+05:30` day ranges) | Hardening — Timezone Parity | Assumes single-hospital IST zone |
| **ADR-008** | Auto-Bill on Admission + Sample Rate Constants | Remove manual bill dead-ends at discharge without extra catalog tables | `createBillInTx` inside `createAdmission` + [`src/lib/rates.ts`](src/lib/rates.ts) | UX Polish — Smooth Journey | Sample tariffs updated in code rather than admin UI |
| **ADR-009** | `npm` + `build:webpack` Dual Script | Keep deterministic CI/Vercel builds while supporting restricted Windows sandboxes | `package-lock.json` + separate `build:webpack` fallback | Env Audit — Reproducibility | Two build commands documented for Windows vs Linux |
| **ADR-010** | Non-Blocking `lockBedNowait` (`NOWAIT` / `55P03`) | Eliminate `20s` `P2028` queue timeouts (`500`s) during simultaneous bed bursts | [`src/lib/db-locks.ts`](src/lib/db-locks.ts) `FOR UPDATE NOWAIT` + `P2028 -> 409` fallback | Stage D (`R-10`) — Availability | Concurrent contenders receive instant `409` rather than queuing |
| **ADR-011** | PostgreSQL `sessionVersion` + `LoginAttempt` Table | Provide immediate session revocation & brute-force rate limiting without adding Redis | DB columns/tables checked via `getCurrentUser` & [rate-limit.ts](src/lib/rate-limit.ts) | Stage D (`R-02`, `R-04`) | Adds lightweight Indexed Postgres reads on session & login paths |
| **ADR-012** | PostgreSQL `trg_audit_log_immutable` Trigger | Enforce append-only audit logs even against raw SQL writes while keeping local demo resets working | `BEFORE UPDATE OR DELETE` trigger with tx-local `hims.allow_audit_purge` guard | Stage D (`R-07`) — Governance | Requires DB owner or explicit `SET LOCAL` purge flag for local resets |

---

## 6. Repository Tree & Plain-English Guide for Non-Technical Readers

```text
HIMSS/
├── .github/workflows/ci.yml     # Automated checks on every push (typecheck, lint, 71 tests, build, security audit)
├── .env.example                 # Template listing required secret keys (zero real passwords or credentials)
├── docker-compose.yml           # One-command local PostgreSQL 16 database setup (port 55432)
├── package.json                 # Project dependencies & scripts (dev, test, verify:e2e, verify:invariants, build)
├── prisma/
│   ├── schema.prisma            # Master blueprint of all hospital tables, counters, and LoginAttempt buckets
│   ├── migrations/              # 3 versioned SQL migrations (partial unique indexes, 12 CHECKs, AuditLog trigger)
│   ├── seed-data.ts             # Shared synthetic demo dataset (4 staff, 4 doctors, 3 wards, 10 beds, 4 patients)
│   └── seed.ts                  # Idempotent CLI seed runner invoking seed-data.ts
├── scripts/
│   ├── verify-live-workflow.ts  # Automated E2E test exercising all 8 hospital workflow steps + RBAC overrides
│   ├── check-invariants.ts      # Auditor script proving occupied beds == active admissions & all bills balance
│   └── reset-demo.ts            # Production-guarded single-transaction reset restoring clean synthetic demo data
├── tests/
│   ├── unit/                    # Fast checks: paise math, UHID, IST dates, DB safety, rate-limit, session revocation, WCAG static checks
│   └── integration/             # Role permissions, cross-doctor isolation, CSRF/proxy, & row-lock race tests
├── docs/
│   ├── audit/                   # 11 full Black-Box, White-Box, Grey-Box, ASVS, DPDP & WCAG audit deliverables (`01`–`11`)
│   └── *.md / *.yaml / *.json   # PRD, Architecture, Database Spec, API Docs, OpenAPI 3.0, Postman, Decisions & Walkthrough
└── src/
    ├── proxy.ts                 # Digital front gate: sends guests to /login & blocks cross-origin/Referer API requests
    ├── lib/                     # 16 core utilities (auth, rate-limit, redirect, db-locks, db-safety, rbac, money, ist, uhid, etc.)
    ├── validators/              # 9 strict Zod 4.6.7 schema modules rejecting invalid inputs and extra fields
    ├── services/                # 9 transactional hospital business-rule engines
    ├── components/              # 7 shared UI components (AppShell, BedPickerBoard, JourneyRail, StatusBadge, LoadingSkeleton, ConfirmModal, LogoutButton)
    └── app/
        ├── (auth)/login/        # Staff sign-in screen with sanitized redirects & 1-click synthetic demo accounts
        ├── (dashboard)/         # 14 role-aware screens (Dashboard, Patients, OPD, Consultations, Wards, Admissions, Billing, Discharges, Reports, Doctors, Users, Audit Logs)
        └── api/                 # 28 route files (38 handlers) powering every interactive & REST workflow
```

### Plain-English Guide for Non-Technical Readers
- **`prisma/` (The Filing Room Rules):** Guarantees no two patients get the same UHID number, no doctor gets double-booked at the same minute, no physical bed holds two patients, no bill turns negative, and no audit record can be silently altered or deleted.
- **`src/proxy.ts`, `src/lib/auth.ts` & `src/lib/rbac.ts` (Hospital Security Badges & Session Locks):** Signing out immediately invalidates your session badge on the server (`sessionVersion`). Receptionists can register patients, schedule visits, admit patients, and collect payments without viewing confidential consultation diagnoses. Doctors can open only their assigned patients and appointments (`403` for other doctors' patients/admissions/bills). Administrators manage staff, wards, beds, audit logs, and documented payment overrides.
- **`src/services/` (Hospital Standard Operating Procedures):** Groups multi-step work into all-or-nothing database transactions—when discharging a patient, saving the discharge summary, closing the admission, and freeing the physical bed happen together or not at all.

---

## 7. Demo Credentials & Live Walkthrough

Visit **https://himss-portal.vercel.app** or use the 1-click demo selectors on `/login`:

| Role | Email | Password | Core Scope |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@hims.demo` | `Admin@1234` | Full system access, user/doctor/ward administration, immutable audit logs, audited dues overrides |
| **Reception** | `reception@hims.demo` | `Reception@1234` | Patient registration, 30-min OPD booking, IPD admission, billing/payments, zero-dues discharge |
| **Doctor 1** | `dr.sharma@hims.demo` | `Doctor@1234` | Own OPD queue, locked clinical consultations & prescriptions, own inpatients only |
| **Doctor 2** | `dr.iyer@hims.demo` | `Doctor@1234` | Cardiology specialist (verify cross-doctor patient/consultation/admission isolation) |

Follow the 10-screen walkthrough script in [docs/submission.md](docs/submission.md) to walk end-to-end from Registration (`HIMS-...`) -> OPD Booking -> Locked Consultation -> Admission + Auto-Bill -> Visual Bed Locking -> Itemized Billing -> Discharge Dues Block -> Payment Settlement -> Atomic Bed Release.

---

## 8. Verified Status & Enterprise Readiness Roadmap

To keep project communication completely transparent, below is the exact distinction between what is verified today versus follow-up checks needed before onboarding real patients:

### Verified Completed Controls (Current Main Deployment)
- **Automated Static, Unit & Integration Gates:** `npm run typecheck` (`0` errors), `npm run lint` (`0` errors), `npx vitest run` (**`12` test files / `71` tests passing**, including [accessibility.test.ts](tests/unit/accessibility.test.ts)), `npm run build` (`45` routes), and GitHub Actions CI ([run `49804300803`](https://github.com/HarshkumarG007/HIMSS/actions/runs/49804300803)).
- **Isolated Neon Staging Verification (`audit-staging` / `br-wild-block-av7xfwnw`):** Passed `13/13` Black-Box, Grey-Box, Concurrency (`8`-way bed race `201=1, 409=7, 5xx=0`), login rate-limiting (`429`), post-logout replay (`401`), SQL `AuditLog` trigger enforcement, and full invariant recalculation.
- **Production Database & Live Checks (`br-snowy-mountain-avv99u0g`):** `3` additive migrations up to date, `npm run verify:invariants` clean (`0` corrupted beds/bills), and read-only smoke verification passing (`/login` security headers + CSP, `/api/patients` `401` + `no-store`, `/api/health` `200` once Neon compute wakes from idle). *(Note: On free-tier Neon scale-to-zero, the very first cold request after idle can briefly return `503 DB_UNAVAILABLE` until compute resumes ~seconds later.)*

### Pending Portfolio & Enterprise Follow-Ups (`Not Yet Completed`)

| Track | Remaining Item | Why It Matters |
| :--- | :--- | :--- |
| **Portfolio Polish** | Live Chrome E2E, `375px` / `768px` / `1280px` visual layout & computed WCAG 2.2 AA contrast sweep + screen-reader check | Static semantic checks pass in CI; live browser DOM/contrast renders require an interactive Chrome session (`127.0.0.1:9222`) |
| **Portfolio Polish** | Capture 8–12 clinical workflow screenshots & record 3–5 minute demo walkthrough | Completes final portfolio & assignment artifacts listed in [docs/task.md](docs/task.md) |
| **Enterprise Security** | Compatible `prisma@7+` upgrade evaluation | Resolves remaining `4 high` transitive CLI advisories in `@prisma/config` (`deepmerge-ts`, `effect`); `0` critical runtime advisories remain after `zod@4.6.7` |
| **Enterprise Ops & Compliance** | Cloud IAM controls, Neon PITR/backup restore drill, 180-day CERT-In SIEM log archival & formal DPDP Act 2023 DPO sign-off | Mandatory governance and infrastructure assurances before ever handling real patient PHI/SPDI |

---

## 9. Local Setup, Tests & Invariant Verification

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env` and supply your `DATABASE_URL` and a 32+ character `AUTH_SECRET` (optional `DEFAULT_TAX_RATE_BPS="500"`).
3. **Start PostgreSQL & apply schema + seed:**
   ```bash
   docker compose up -d
   npx prisma migrate deploy
   npx prisma db seed
   ```
4. **Run the development server:**
   ```bash
   npm run dev
   ```
5. **Run all verification suites:**
   ```bash
   npm run typecheck
   npm run lint
   npm test                  # 12 test files, 71 unit, security, isolation, concurrency & accessibility tests
   npm run verify:invariants # Verifies bed/admission parity & recomputes every DB bill
   npm run build             # (or npm run build:webpack on restricted Windows sandboxes)
   ```
6. **Reset demo data (guarded) & run live end-to-end verification:**
   ```bash
   ALLOW_DEMO_RESET=true npm run db:reset-demo     # Refuses NODE_ENV=production; remote hosts require CONFIRM_DB_HOST
   BASE_URL=https://himss-portal.vercel.app npm run verify:e2e
   ```

---

## 10. About the Author

**Harsh Kumar Gupta** · *Varanasi, India* · Full-Stack & AI/ML Systems Engineer

- **Engineering Portfolio (`HARSH-LAB`):** [harsh-lab-one.vercel.app](https://harsh-lab-one.vercel.app/)
- **LinkedIn:** [linkedin.com/in/harshkumarg](https://www.linkedin.com/in/harshkumarg/)
- **GitHub:** [github.com/HarshkumarG007](https://github.com/HarshkumarG007)
- **Credly (Google Specializations — 11 Badges):** [credly.com/users/harshkumarg](https://www.credly.com/users/harshkumarg)
- **Credly (IBM SkillsBuild Faculty & AI/ML — 8 Badges):** [credly.com/users/harsh-kumar-gupta.03963a54](https://www.credly.com/users/harsh-kumar-gupta.03963a54/badges/credly)

### Interdisciplinary Background
> *"I care less about collecting tools and more about understanding the system around them: data invariants, architecture, trade-offs, security boundaries, and failure modes."*

**HIMSS Portal** sits at the exact intersection of my clinical, analytical, and software engineering training:

- **Clinical & Regulatory Fluency (`D.Pharm`, BTEUP):** Training in pharmacy and clinical workflows directly shaped domain safeguards—separating non-clinical front-desk scheduling from clinical consultation records (`{ redacted: true }` for `RECEPTION`), enforcing doctor-level inpatient/bill isolation, locking signed-off doctor visits (`409 CONSULTATION_LOCKED`), structuring prescription dosage/frequency lines, and preserving immutable discharge audit trails.
- **Systems & Applied Computing (`MCA`, Kashi Institute of Technology · `B.Sc.` Maths, Physics, Chemistry):** Experience as an **AI & Robotics Specialist (Arque Technologies)** and **IBM SkillsBuild Faculty** builds on mathematical rigor and practical full-stack architecture—reflected here in PostgreSQL partial unique indexes, `NOWAIT` + compare-and-set bed locking, integer-paise arithmetic, and backend RBAC enforcement.
- **Security, Data & UX Discipline:** Grounded across security engineering, database modeling, analytics, and human-centered UI design so operational teams get a calm, responsive workspace without sacrificing structural backend integrity.

### Verified Credentials & Technical Foundations

| Area | Verified Credential | Issuer | Verification |
| :--- | :--- | :--- | :--- |
| **Cybersecurity** | Google Cybersecurity Professional Specialization (V2) | Google · Credly | [Verify (`SN3N0XYDO00K`)](https://www.coursera.org/account/accomplishments/specialization/SN3N0XYDO00K) |
| **User Experience** | Google UX Design Professional Specialization | Google · Credly | [Verify (`6SU2TSZZ6QNH`)](https://www.coursera.org/account/accomplishments/specialization/6SU2TSZZ6QNH) |
| **Data & Analytics** | Google Advanced Data Analytics, Data Analytics & Business Intelligence | Google · Credly | [Verify (`5QSTRLXIOFH9`)](https://www.coursera.org/account/accomplishments/specialization/5QSTRLXIOFH9) |
| **Automation & Ops** | Google IT Automation with Python & IT Support (v2) | Google · Credly | [Verify (`FF8MNOPUAS8F`)](https://www.coursera.org/account/accomplishments/specialization/FF8MNOPUAS8F) |
| **Project Delivery** | Google Project Management (v2), AI & Prompting Essentials | Google · Credly | [Verify (`LXNE3KDGPZVE`)](https://www.coursera.org/account/accomplishments/specialization/LXNE3KDGPZVE) |
| **AI / ML & Faculty** | IBM SkillsBuild Faculty & 8 AI/ML Badges (NLP, GenAI, Supervised/Unsupervised ML) | IBM SkillsBuild · Credly | [IBM Credly Wallet](https://www.credly.com/users/harsh-kumar-gupta.03963a54/badges/credly) |
| **SQL & Databases** | HackerRank SQL Skill Certificate | HackerRank | [Verify (`FB125F190852`)](https://www.hackerrank.com/certificates/fb125f190852) |
| **National AI & Internship** | India AI Mission (LLM for Young Developers, Yuva AI) & IBM PBEL AI Internship | IndiaAI / IBM | [Credly Profile](https://www.credly.com/users/harshkumarg) |

### Selected Related Systems (`HarshkumarG007`)
- [**SlowLight**](https://github.com/HarshkumarG007/SlowLight) — End-to-end encrypted web workspace using React, WebAuthn Passkeys, Fastify, and PostgreSQL Row-Level Security (RLS).
- [**PRERNA**](https://github.com/HarshkumarG007/PRERNA) — Local-first React + Rust/Tauri platform with SQLCipher encryption, psychometric instruments, and privacy-gated safety architecture.
- [**Aegis**](https://github.com/HarshkumarG007/Aegis) — Authorization-monotone RAG & fail-closed AI security testing framework.
- [**COGNIGUARD**](https://github.com/HarshkumarG007/COGNIGUARD) — Neuro-symbolic GDPR/SOC2 compliance verification combining LLMs and Neo4j knowledge graphs.
- [**DocuParseAi**](https://github.com/HarshkumarG007/DocuParseAi) — Privacy-first invoice/voucher OCR pipeline with spatial token alignment.

Explore the full engineering catalog across 20+ repositories on [**GitHub**](https://github.com/HarshkumarG007?tab=repositories) and [**HARSH-LAB**](https://harsh-lab-one.vercel.app/).

---

## License
Licensed under the [MIT License](LICENSE) — Copyright (c) 2026 Harsh Kumar Gupta (`HarshkumarG007`).
