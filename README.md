# HIMSS Portal — Hospital Information & Management System

> **A full-stack, transaction-safe clinical operations platform connecting patient registration, OPD scheduling, consultations, IPD bed allocation, integer-paise billing, and audited discharge workflows.**

[![Live App](https://img.shields.io/badge/Live_Deployment-himss--portal.vercel.app-0F766E?style=for-the-badge)](https://himss-portal.vercel.app)
[![Next.js](https://img.shields.io/badge/Next.js-16.5-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/Neon_PostgreSQL-Prisma_6-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://neon.tech/)
[![License: MIT](https://img.shields.io/badge/License-MIT-slate?style=for-the-badge)](LICENSE)

- **Live Application:** https://himss-portal.vercel.app
- **Source Repository:** https://github.com/HarshkumarG007/HIMSS
- **Author:** **Harsh Kumar Gupta** · [Portfolio (`HARSH-LAB`)](https://harsh-lab-one.vercel.app/) · [LinkedIn](https://www.linkedin.com/in/harshkumarg/) · [GitHub](https://github.com/HarshkumarG007) · [Credly](https://www.credly.com/users/harshkumarg) · [IBM Credly Wallet](https://www.credly.com/users/harsh-kumar-gupta.03963a54/badges/credly)
- **Interactive Walkthrough Guide:** [docs/submission.md](docs/submission.md)
- **API Specifications:** [API Reference](docs/api.md) · [OpenAPI 3.0.3](docs/openapi.yaml) · [Postman Collection](docs/postman_collection.json)

> **Synthetic Data Notice:** All patient profiles, clinical notes, bills, and user accounts (`@hims.demo`) in this showcase are synthetic demonstration records. Never enter real personal health information (PHI/PII) or use this environment for real clinical care.

---

## Table of Contents
1. [Executive Overview](#1-executive-overview)
2. [System Architecture (ASCII Blueprints)](#2-system-architecture-ascii-blueprints)
3. [Phase, Feature & Module Flows (Mermaid Diagrams)](#3-phase-feature--module-flows-mermaid-diagrams)
4. [Step-by-Step Build Journey, Real Challenges & Proof](#4-step-by-step-build-journey-real-challenges--proof)
5. [Engineering Decision Journal (What · Why · How · When · For)](#5-engineering-decision-journal-what--why--how--when--for)
6. [Repository Tree & Plain-English Guide for Non-Technical Readers](#6-repository-tree--plain-english-guide-for-non-technical-readers)
7. [Demo Credentials & Live Walkthrough](#7-demo-credentials--live-walkthrough)
8. [Local Setup, Tests & Invariant Verification](#8-local-setup-tests--invariant-verification)
9. [About the Author](#9-about-the-author)

---

## 1. Executive Overview

Hospital workflows fail in the gaps between departments: duplicate patient charts, double-booked doctors, two admissions pointing to the same physical bed, floating-point rounding drift on invoices, and patients discharged before dues clear or without releasing bed inventory.

**HIMSS Portal** eliminates those hand-off failures by anchoring every clinical and financial event to a single **PostgreSQL-backed patient spine** (`Patient` -> `Appointment` -> `Consultation` -> `Admission` -> `Bed` -> `Bill` -> `Payment` -> `Discharge`) enforced at **both** the TypeScript domain-service layer and database constraint/index layer.

### Core Engineering Guarantees
- **Concurrency-Safe Scheduling & Bed Allocation:** Enforced via PostgreSQL **partial unique indexes** (`WHERE status <> 'CANCELLED'` / `WHERE status = 'ADMITTED'`) paired with compare-and-set bed updates (`UPDATE ... WHERE status = 'AVAILABLE'`).
- **Financial Precision:** Every Rupee amount is computed in **integer paise** (`100 paise = ₹1.00`) and basis-point tax (`500 bps = 5.00%`) through one pure engine (`src/lib/money.ts`), re-verified by `npm run verify:invariants`.
- **Defense-in-Depth RBAC & Clinical Privacy:** `bcryptjs` password hashing, `HttpOnly` signed JWT cookies (`hims_session`), live `active` status verification per request, server-side `requireRole()` checks, same-origin CSRF checks in `src/proxy.ts`, and automatic redaction of sensitive consultation notes when front-desk staff inspect patient histories.
- **IST (`Asia/Kolkata`) Temporal Determinism:** Cloud servers run in UTC; dedicated `Asia/Kolkata` date helpers ensure midnight KPI rollovers, appointment date filters, and yearly UHID/Bill sequences never drift in production.

---

## 2. System Architecture (ASCII Blueprints)

### 2.1 High-Level Modular Monolith Architecture

```text
+-----------------------------------------------------------------------------------+
|                        CLIENT BROWSER (Desktop / Tablet / Mobile)                 |
|  - Responsive AppShell (Role-aware Sidebar + Mobile Drawer)                       |
|  - Client Validation (Zod) + Optimistic Loading / Confirm Modals                  |
+-----------------------------------------+-----------------------------------------+
                                          | HTTPS + HttpOnly Cookie (hims_session)
                                          v
+-----------------------------------------------------------------------------------+
|                    EDGE / PROXY & SECURITY BOUNDARY (src/proxy.ts)                |
|  1. Page Routes: Redirects unauthenticated visitors -> /login?next=... (307)      |
|  2. Mutating /api/* (POST/PATCH/DELETE): Enforces Same-Origin Host check (403)    |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|                  NEXT.JS 16 APP ROUTER API ADAPTERS (src/app/api/**)              |
|  [24 REST Endpoints] -> requireRole() -> Zod .parse() -> Service -> handleApiError|
+-----------------------------------------+-----------------------------------------+
                                          |
        +---------------------------------+---------------------------------+
        v                                 v                                 v
+-----------------------+   +---------------------------+   +-----------------------+
| Pure Domain Libraries |   |   Transactional Services  |   |   Validation Layer    |
|     (src/lib/*)       |   |     (src/services/*)      |   |   (src/validators/*)  |
| - rbac.ts (Matrix)    |   | - patient-service.ts      |   | - patient.ts          |
| - money.ts (Paise)    |   | - appointment-service.ts  |   | - appointment.ts      |
| - uhid.ts (Sequences) |   | - consultation-service.ts |   | - consultation.ts     |
| - ist.ts (Kolkata TZ) |   | - ward-admission-svc.ts   |   | - ward-bed.ts         |
| - rates.ts (Tariffs)  |   | - billing-service.ts      |   | - billing.ts          |
| - auth.ts (JWT/Cookie)|   | - discharge-service.ts    |   | - discharge.ts        |
+-----------------------+   +-------------+-------------+   +-----------------------+
                                          |
                                          | Prisma Client + withTransaction()
                                          | (maxWait: 10s, timeout: 20s)
                                          v
+-----------------------------------------------------------------------------------+
|                    NEON SERVERLESS POSTGRESQL (aws-us-east-1)                     |
|  - Foreign Keys (ON DELETE RESTRICT/CASCADE)                                      |
|  - Atomic Counters (UhidCounter, BillCounter)                                     |
|  - Partial Unique Indexes (Slot Exclusion, Active Bed Lock, Single Active Admit)  |
|  - Append-Only AuditLog (Overrides, Bed Status Changes, Bill Edits, User Changes) |
+-----------------------------------------------------------------------------------+
```

### 2.2 Per-Request Security & Error Mapping Pipeline

```text
Incoming Request
   |
   +--> [1] Mutating API + Origin present? --(Host mismatch)--> 403 FORBIDDEN_ORIGIN
   |
   +--> [2] JWT Cookie valid & User.active === true in DB? --(No)--> 401 UNAUTHORIZED
   |
   +--> [3] User.role allowed for endpoint/resource? --------(No)--> 403 FORBIDDEN
   |
   +--> [4] Zod schema validation passes? -------------------(No)--> 400 VALIDATION_ERROR
   |
   +--> [5] Transactional Domain Service
            |--> Slot taken / Occupied bed / Unpaid dues --> 409 CONFLICT
            |--> Overpayment / Bad date / Locked period  --> 422 UNPROCESSABLE_ENTITY
            +--> Success (Committed Atomically) -----------> 200 OK / 201 CREATED
```

### 2.3 Phase-by-Phase Execution Blueprint

```text
[Phase 1: Schema & Invariants] --> Partial unique indexes + integer paise + AuditLog
         |
         v
[Phase 2: Security & Auth]     --> bcryptjs + jose HttpOnly cookie + ROLE_PERMISSIONS
         |
         v
[Phase 3: Core Clinical APIs]  --> 9 domain services + 24 Zod-validated route handlers
         |
         v
[Phase 4: Clinical Workspace]  --> Responsive Tailwind UI + ConfirmModals + Slot/Bill UX
         |
         v
[Phase 5: Verification & Cloud]--> 38 Vitest tests + Neon pooler tuning + Live E2E/Invariants
```

---

## 3. Phase, Feature & Module Flows (Mermaid Diagrams)

### 3.1 Complete 8-Step Patient Journey Across Modules

```mermaid
flowchart LR
    S1["1. Registration (UHID)"] --> S2["2. OPD Booking (Slot Guard)"]
    S2 --> S3["3. Consultation (Doctor Lock)"]
    S3 --> S4["4. IPD Admission + Auto-Bill"]
    S4 --> S5["5. Bed Allocation (CAS Lock)"]
    S5 --> S6["6. Itemized Billing & Payments"]
    S6 --> S7["7. Discharge Gate (Dues Check)"]
    S7 --> S8["8. Bed Release & Timeline"]
```

### 3.2 Relational Database Schema (`prisma/schema.prisma`)

```mermaid
erDiagram
    User ||--o| Doctor : "links login"
    User ||--o{ AuditLog : "records governance"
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
    BOOKED --> CONFIRMED: "Reception/Admin confirm"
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
    AVAILABLE --> OCCUPIED: "Atomic Admission Lock (CAS)"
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
    API->>Svc: requireRole([ADMIN, RECEPTION]) + Zod parse
    Svc->>DB: Begin withTransaction
    Svc->>DB: Load Admission + Bed + Recomputed Bill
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

### 3.5 Role-Based Access & Clinical Privacy Model

```mermaid
flowchart TD
    Auth["Signed JWT Cookie + Live User.active DB Check"] --> Role{User Role}
    Role -->|ADMIN| Adm["Full Access: Users, Doctors, Wards/Beds, Audited Dues Override, Audit Logs, Clinical View"]
    Role -->|RECEPTION| Rec["Front Desk: Patients, Appointments, Admissions, Bills/Payments, Zero-Dues Discharge"]
    Role -->|DOCTOR| Doc["Clinical Scope: Own Appointments, Record/Lock Consultations, Read Inpatients"]
    Rec -->|"GET /patients/[id] or /appointments"| Mask["Clinical Notes & Prescriptions Redacted ({ redacted: true })"]
    Doc -->|"Other Doctor's Appointment"| Deny["403 Forbidden (Doctor Ownership Enforced)"]
```

---

## 4. Step-by-Step Build Journey, Real Challenges & Proof

Rather than stopping at static screens, the engineering cycle focused on uncovering real failure modes and locking them down with repeatable tests:

### Step 1 — Schema Modeling & Database-First Invariants
- **Challenge:** Relying solely on application `if (exists) throw` checks leaves race windows open when two front-desk clerks click **Book Appointment** or **Admit to Bed** within milliseconds.
- **Solution:** Wrote three PostgreSQL **partial unique indexes** directly inside [`prisma/migrations/20261215000000_init/migration.sql`](prisma/migrations/20261215000000_init/migration.sql#L430-L441) (`uniq_doctor_active_appointment_slot`, `uniq_active_admission_bed`, `uniq_active_admission_patient`) combined with an atomic compare-and-set update (`tx.bed.updateMany({ where: { id, status: "AVAILABLE" }, data: { status: "OCCUPIED" } })`) in [`src/services/ward-admission-service.ts`](src/services/ward-admission-service.ts#L231-L242).
- **Proof:** Concurrent allocation tests (`409 BED_NOT_AVAILABLE`, `409 SLOT_ALREADY_BOOKED`) pass in Vitest integration tests and live E2E runs (`verify:e2e`).

### Step 2 — Cloud PostgreSQL (`Neon aws-us-east-1`) Transaction Latency Bug
- **Challenge Faced:** After provisioning **Neon PostgreSQL**, live E2E runs exposed an interactive transaction expiration inside `createAdmission` (`5302 ms` vs Prisma's default `5000 ms` timeout) due to WAN round-trips across multiple queries.
- **Thought Process & Solution:** Auditing every query inside `withTransaction` (`src/lib/prisma.ts`) revealed two fixes: (a) execute static read validations (`patient` and `doctor` lookups) *before* acquiring the transaction connection, and (b) standardize `withTransaction(fn, { maxWait: 10000, timeout: 20000 })` across all write services.
- **Proof:** Live E2E (`verify:e2e`) dropped cleanly to consistent completion (`~11s` total across all 8 steps + overrides) on `https://himss-portal.vercel.app`.

### Step 3 — UTC vs IST (`Asia/Kolkata`) Date Drift on Serverless Deployments
- **Challenge Faced:** Vercel Node.js functions run in **UTC**. Using `new Date().getHours()` / local midnight math shifts `"Today's Appointments"` to yesterday between `00:00` and `05:30 IST` and skews Jan 1st UHID/Bill year rollovers.
- **Solution:** Created [`src/lib/ist.ts`](src/lib/ist.ts) (`getIstYear`, `getIstDayRange`, `getIstTimeHHMM`, `computeStayDays`) and explicit `timeZone: "Asia/Kolkata"` formatters in [`src/lib/format.ts`](src/lib/format.ts).
- **Proof:** Verified in [`tests/unit/rbac-ist.test.ts`](tests/unit/rbac-ist.test.ts) using exact UTC/IST boundary instants (`2026-12-31T19:00:00.000Z` -> IST year `2027`).

### Step 4 — Integer-Paise Financial Engine & Auto-Billing Workflow Fix
- **Challenge Faced:** Manual bill creation after admission risked leaving an admitted patient without a bill at discharge, while floating-point calculations risk rounding discrepancies across discounts and GST tax.
- **Solution:** Implemented pure integer-paise arithmetic in [`src/lib/money.ts`](src/lib/money.ts), extracted `createBillInTx` inside [`src/services/billing-service.ts`](src/services/billing-service.ts) so every IPD admission auto-creates its primary `Bill` atomically (with configurable `DEFAULT_TAX_RATE_BPS`), added 1-click **Pre-fill Bed Stay** + **Quick-Pick Sample Rates** in [`src/app/(dashboard)/billing/[id]/page.tsx`](src/app/(dashboard)/billing/[id]/page.tsx), and wrote [`scripts/check-invariants.ts`](scripts/check-invariants.ts).
- **Proof:** `npm run verify:invariants` validates against live Neon data that `occupiedBeds === activeAdmissions` and every `Bill` row matches its exact line-item & payment recomputation (`10` unit tests in `money-uhid.test.ts` + live Neon verification).

### Step 5 — Clinical Privacy Redaction, Consultation Locking & Same-Origin CSRF
- **Challenge Faced:** Role isolation requires more than hiding nav links: Reception needed patient demographics and visit history without inspecting sensitive clinical consultation text, completed consultations needed post-sign-off immutability, and cookie-authenticated mutating APIs needed origin verification.
- **Solution:** Added `ROLE_PERMISSIONS` matrix (`src/lib/rbac.ts`), redacted `consultation` objects to `{ id, createdAt, redacted: true }` for `RECEPTION` (`patient-service.ts`, `appointment-service.ts`), enforced `409 CONSULTATION_LOCKED` on `COMPLETED` visits (`consultation-service.ts`), masked deactivated-account status during login (`401 Invalid email or password`), enforced same-origin `Origin` checks on mutating `/api/*` requests (`src/proxy.ts`), restricted non-occupied bed status toggles to `ADMIN` with `AuditLog`, and required transaction references on non-cash payments (`billing.ts`).
- **Proof:** All `38` Vitest tests across `5` suites and live E2E security checks pass cleanly.

### Step 6 — Toolchain & Local Windows Sandbox Determinism
- **Challenge Faced:** Windows restricted environments blocked `pnpm` global config paths and Turbopack NTFS junction creation (`os error 5`).
- **Solution:** Standardized on `npm` with deterministic `package-lock.json` and added `"build:webpack": "prisma generate && next build --webpack"` in [`package.json`](package.json) while preserving standard `npm run build` for Linux/Vercel production builds.

---

## 5. Engineering Decision Journal (What · Why · How · When · For)

Full details live in [docs/decisions.md](docs/decisions.md). Highlights:

| ADR | What Was Decided | Why | How Implemented | When & For Whom | Trade-Off Accepted |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ADR-001** | Next.js 16 Modular Monolith | Avoid CORS/cookie overhead & split-repo drift while keeping clean layers | Thin Route Handlers (`api/*`) + pure domain services (`services/*`) | Phase 1 — Velocity & Atomic Ops | UI & API deploy together; services remain portable |
| **ADR-002** | Partial Unique Indexes + CAS | Stop double-booked doctors & dual bed allocations under parallel hits | SQL `WHERE status` unique indexes + `bed.updateMany` CAS check | Phase 2 — Clinical Safety | Requires PostgreSQL (cannot downgrade to SQLite) |
| **ADR-003** | Integer Paise + `recalculateBillInTx` | Eliminate IEEE-754 rounding errors on discounts, tax, & dues | Pure `money.ts` helpers + single TX recalculation + invariant script | Phase 2–3 — Ledger Accuracy | Input forms convert rupees <-> integer paise at boundary |
| **ADR-004** | `ADMIN`/`RECEPTION`/`DOCTOR` + Redaction | Separate admin governance, front-desk coordination, & clinical privacy | Canonical `ROLE_PERMISSIONS` + DTO redaction for `RECEPTION` | Phase 2 & Hardening | Nurse/Lab workflows deferred outside current scope |
| **ADR-005** | Audited Dues Gate on Discharge | Prevent unapproved unpaid discharges while allowing traceable overrides | `409` block unless `ADMIN` + >=10 char reason logged in `AuditLog` | Phase 3 — Financial Governance | Requires explicit Admin role switch for exception flows |
| **ADR-006** | `withTransaction` Cloud Timeout Budget | Fix WAN round-trip timeouts on Neon (`>5s` default ceiling) | Pre-TX static reads + `{ maxWait: 10000, timeout: 20000 }` | Phase 4 — Cloud Reliability | Longer TX lock ceiling requires disciplined query scope |
| **ADR-007** | Explicit `Asia/Kolkata` Date Helpers | Prevent UTC midnight shifts on KPIs & yearly counters | `src/lib/ist.ts` (`Intl.DateTimeFormat` + `+05:30` day ranges) | Hardening Pass — Timezone Parity | Assumes single-hospital IST deployment zone |
| **ADR-008** | Auto-Bill on Admission + Rate Constants | Remove manual bill dead-end without adding unnecessary migration tables | `createBillInTx` inside `createAdmission` + `src/lib/rates.ts` | UX Polish — Smooth Journey | Sample tariffs updated in code rather than admin UI |
| **ADR-009** | `npm` + `build:webpack` Dual Script | Bypass Windows NTFS symlink restrictions while keeping Vercel defaults | `package-lock.json` + separate `build:webpack` verification script | Environment Audit — Reproducibility | Two build commands documented for Windows vs Linux |

---

## 6. Repository Tree & Plain-English Guide for Non-Technical Readers

```text
HIMSS/
├── .env.example                 # Template listing required secret keys (zero real passwords)
├── docker-compose.yml           # One-command local PostgreSQL 16 database setup (port 55432)
├── package.json                 # Project dependencies & scripts (dev, test, verify:e2e, verify:invariants)
├── prisma/
│   ├── schema.prisma            # Master blueprint of all hospital tables & relationships
│   ├── migrations/              # Versioned SQL setup including partial unique indexes & CHECK constraints
│   ├── seed-data.ts             # Shared synthetic demo dataset builder (4 staff, 4 doctors, 3 wards, 10 beds, 4 patients)
│   └── seed.ts                  # Idempotent CLI seed runner invoking seed-data.ts
├── scripts/
│   ├── verify-live-workflow.ts  # Automated "mystery patient" test exercising all 8 hospital steps end to end
│   ├── check-invariants.ts      # Auditor script proving beds match admissions & every bill adds up to the paisa
│   └── reset-demo.ts            # One-command FK-ordered database reset restoring clean synthetic demo data
├── tests/
│   ├── unit/                    # Fast checks on money math, UHID format, IST dates, Zod rules & auth helpers
│   └── integration/             # Role permission & race-condition safety tests across API routes
├── docs/                        # PRD, System Architecture, DB Spec, API Docs, OpenAPI, Postman, Decisions & Security
└── src/
    ├── proxy.ts                 # Digital front gate: sends guests to /login & blocks cross-site API requests
    ├── lib/                     # Shared calculators & security toolkits (money, UHIDs, IST time, JWT auth, RBAC)
    ├── validators/              # Input rulebooks verifying patient forms, bills & prescriptions match clean rules
    ├── services/                # Core hospital rule engine (registration, booking, beds, billing, discharge)
    ├── components/              # Reusable screen building blocks (Sidebar navigation, Status badges, Modals)
    └── app/
        ├── (auth)/login/        # Staff sign-in screen with 1-click synthetic demo account fill
        ├── (dashboard)/         # The interactive hospital screens (Dashboard, Patients, OPD, Wards, Billing, Discharge)
        └── api/                 # Backend JSON endpoints powering every screen & REST integration
```

### Non-Technical "How the Hospital Software Works" Analogy
- **`prisma/` (The Filing Room Rules):** Guarantees no two patients can ever be assigned the same UHID number, no doctor can have two appointments at the same minute, and no bed can hold two admitted patients simultaneously.
- **`src/proxy.ts` & `src/lib/rbac.ts` (Hospital Security Badges):** Receptionists can register patients, schedule visits, manage admissions, collect payments, and discharge settled patients—but cannot read confidential clinical diagnosis notes or override unpaid bills. Doctors see only their own scheduled consultations and lock notes once signed off. Administrators oversee audit trails, staff accounts, ward capacity, and approved payment overrides.
- **`src/services/` (Hospital Standard Operating Procedures):** Runs multi-step actions atomically—for instance, discharging a patient updates the discharge summary, closes the stay, and returns the bed to `AVAILABLE` as one indivisible action so nothing ever stays half-updated.

---

## 7. Demo Credentials & Live Walkthrough

Visit **https://himss-portal.vercel.app** or use the 1-click account buttons on `/login`:

| Role | Email | Password | Core Scope |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@hims.demo` | `Admin@1234` | Full system access, user/doctor/ward administration, audit logs, audited dues overrides |
| **Reception** | `reception@hims.demo` | `Reception@1234` | Patient registration, 30-min OPD booking, IPD admission, billing/payments, zero-dues discharge |
| **Doctor** | `dr.sharma@hims.demo` | `Doctor@1234` | Assigned OPD queue, locked clinical consultations & prescriptions, inpatient view |
| **Doctor 2** | `dr.iyer@hims.demo` | `Doctor@1234` | Cardiology specialist (useful for testing per-doctor consultation isolation) |

Follow the 10-screen walkthrough in [docs/submission.md](docs/submission.md) to exercise Registration -> OPD Booking -> Consultation -> IPD Admission & Bed Locking -> Itemized Billing -> Discharge Dues Gate -> Payment Settlement -> Atomic Bed Release.

---

## 8. Local Setup, Tests & Invariant Verification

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
6. **Reset demo data (local/guarded) & run live end-to-end verification:**
   ```bash
   ALLOW_DEMO_RESET=true npm run db:reset-demo     # Refuses NODE_ENV=production; remote hosts also require CONFIRM_DB_HOST
   BASE_URL=https://himss-portal.vercel.app npm run verify:e2e
   ```

---

## 9. About the Author

**Harsh Kumar Gupta** · *Varanasi, India* · Full-Stack & AI/ML Systems Engineer

- **Engineering Portfolio (`HARSH-LAB`):** [harsh-lab-one.vercel.app](https://harsh-lab-one.vercel.app/)
- **LinkedIn:** [linkedin.com/in/harshkumarg](https://www.linkedin.com/in/harshkumarg/)
- **GitHub:** [github.com/HarshkumarG007](https://github.com/HarshkumarG007)
- **Credly (Google Specializations — 11 Badges):** [credly.com/users/harshkumarg](https://www.credly.com/users/harshkumarg)
- **Credly (IBM SkillsBuild Faculty & AI/ML — 8 Badges):** [credly.com/users/harsh-kumar-gupta.03963a54](https://www.credly.com/users/harsh-kumar-gupta.03963a54/badges/credly)

### Interdisciplinary Background
> *"I care less about collecting tools and more about understanding the system around them: data invariants, architecture, trade-offs, security boundaries, and failure modes."*

**HIMSS Portal** sits at the exact intersection of my clinical, analytical, and software engineering training:

- **Clinical & Regulatory Fluency (`D.Pharm`, BTEUP):** Training in pharmacy and clinical workflows directly shaped domain safeguards—separating non-clinical front-desk scheduling from clinical consultation records (`{ redacted: true }` for `RECEPTION`), locking signed-off doctor visits (`409 CONSULTATION_LOCKED`), structuring prescription dosage/frequency lines, and preserving immutable discharge audit trails.
- **Systems & Applied Computing (`MCA`, Kashi Institute of Technology · `B.Sc.` Maths, Physics, Chemistry):** Experience as an **AI & Robotics Specialist (Arque Technologies)** and **IBM SkillsBuild Faculty** builds on mathematical rigor and practical full-stack architecture—reflected here in PostgreSQL partial unique indexes, compare-and-set bed locking, integer-paise arithmetic, and server-side RBAC enforcement.
- **Security, Data & UX Discipline:** Grounded across security engineering, database modeling, analytics, and human-centered UI design so operational teams get a calm, responsive workspace without sacrificing backend strictness.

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
