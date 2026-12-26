# HospitalOS — DEMO (`HIMSS` Repository)

**A multi-tenant, zero-trust, transaction-safe Hospital Operating System prototype built with Next.js 16, TypeScript, Prisma 7 (`@prisma/adapter-pg`), and PostgreSQL 18 — combining database-enforced clinical/financial invariants, an isolated `PLATFORM_OWNER` control plane, and radical capability transparency (`REALITY FIRST v1.0.11`).**

[![Main CI](https://img.shields.io/badge/main_CI-5%2F5_Verify_Green_(f430295)-15803D?style=flat-square)](https://github.com/HarshkumarG007/HIMSS/actions/runs/51938099990)
[![Tests](https://img.shields.io/badge/Tests-83_Vitest_(361)_%2B_35_PG18_Suites-15803D?style=flat-square)](#13-testing-evidence--5-job-cicd-pipeline)
[![Preview](https://img.shields.io/badge/main_Preview-himss--portal--git--main-0F766E?style=flat-square)](https://himss-portal-git-main-harsh-kumar-g.vercel.app)
[![Frozen Prod](https://img.shields.io/badge/Frozen_v0.1.0--rc.1-himss--portal.vercel.app-475569?style=flat-square)](https://himss-portal.vercel.app)
[![Clinical Status](https://img.shields.io/badge/Clinical_Validation-UNVALIDATED_(0%2F16)-B45309?style=flat-square)](docs/clinical/CLINICAL_WORKFLOW_COVERAGE_MATRIX.md)
[![Release Verdict](https://img.shields.io/badge/Production_Release-HARD_HOLD_(RB--01..10)-B91C1C?style=flat-square)](RELEASE_READINESS.md)
[![Next.js](https://img.shields.io/badge/Next.js-16.5.1-111827?style=flat-square)](next.config.ts)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18.7_%C2%B7_Prisma_7.10.1-2563EB?style=flat-square)](prisma/schema.prisma)
[![License: MIT](https://img.shields.io/badge/License-MIT-475569?style=flat-square)](LICENSE)

**Quick Links:** [Live Preview (`main`)](https://himss-portal-git-main-harsh-kumar-g.vercel.app) · [Current State Audit](docs/CURRENT_STATE_AUDIT.md) · [HospitalOS 3.0 Roadmap](docs/HOSPITALOS_3_0_PRODUCT_ROADMAP.md) · [Pitch Kit](docs/pitch/INVESTOR_PITCH_KIT.md) · [OpenAPI 3.1](docs/openapi.yaml) · [Clinical Hazards](docs/clinical/CLINICAL_HAZARD_REGISTER.md) · [Coverage Matrix](docs/clinical/CLINICAL_WORKFLOW_COVERAGE_MATRIX.md) · [eMAR Spec (`#53+`, Gated)](docs/clinical/EMAR_CANDIDATE_SPEC_PRE_M53.md) · [Known Limitations](KNOWN_LIMITATIONS.md) · [Release Readiness](RELEASE_READINESS.md) · [Audits (`01`–`19`)](docs/audit/19_TASK002_1_SECURITY_REMEDIATION_AND_REAUDIT.md)

**Author:** **Harsh Kumar Gupta** — [HARSH-LAB](https://harsh-lab-one.vercel.app/) · [LinkedIn](https://www.linkedin.com/in/harshkumarg/) · [GitHub](https://github.com/HarshkumarG007) · [Credly](https://www.credly.com/users/harshkumarg)

> **Branding & Legal Hold Notice (`REALITY FIRST v1.0.11`):** Public UI renders neutral **`HospitalOS — DEMO`** branding — an independent software prototype, **not affiliated with, endorsed by, or certified by HIMSS®** or any healthcare accreditation organization (`RB-08`). All data, accounts, prescriptions, lab specimens, and financial outputs are **strictly synthetic demonstration fixtures** running on free-tier infrastructure (**₹0 incremental cloud spend**). **Do NOT enter real PHI/SPDI or use for clinical, financial, emergency, or legal decisions.** Neon offers **no India region** — real Indian PHI requires buyer-funded PostgreSQL 18 in `ap-south-1` (Mumbai) or hospital on-prem.

### Three Separate Status Axes (Never Conflated)

| Axis | Status @ `main` (`f430295`) | Meaning |
| :--- | :--- | :--- |
| **Engineering Verification** | **`CI-VERIFIED` (`5/5` Verify Jobs GREEN)** | Automated unit, integration, real PG 18, Playwright E2E/WCAG, non-root Docker, and Tauri Rust checks pass ([Run `51938099990`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51938099990)). |
| **Clinical Validation** | **`UNVALIDATED` (`0/16` Workflows)** | `CH-01`–`CH-17` (+ proposed eMAR `CH-18`–`CH-22`) have **not** been validated or signed off by practicing clinicians. |
| **Production Release** | **`FAIL / HARD RELEASE HOLD`** | `RB-01`–`RB-10` remain open (VAPT, CDSCO MDSW, DPDP/MHCA/THOTA counsel, contact mailbox `RB-05`, India hosting, vendor certs). `release/production` (`06c03ca`) and Neon `production` (`16` migrations) stay **frozen & untouched**. |

---

## Navigation

- [1. Executive Snapshot & Environment Map](#1-executive-snapshot--environment-map)
- [2. Master System Architecture (Mermaid + ASCII)](#2-master-system-architecture-mermaid--ascii)
- [3. End-to-End Patient, Clinical & Operational Flow](#3-end-to-end-patient-clinical--operational-flow)
- [4. Complete Feature & Module Matrix (Built vs Partial vs Sandbox vs Planned)](#4-complete-feature--module-matrix-built-vs-partial-vs-sandbox-vs-planned)
- [5. Phase-by-Phase & Slice-by-Slice Evolution (`#1`–`#52` + Gated `#53+`)](#5-phase-by-phase--slice-by-slice-evolution-152--gated-53)
- [6. Three-Layer Zero-Trust Security, Dual Auth Planes & RBAC](#6-three-layer-zero-trust-security-dual-auth-planes--rbac)
- [7. Database Architecture, RLS & Structural Invariants](#7-database-architecture-rls--structural-invariants)
- [8. Transaction Safety, Concurrency & Financial Integrity](#8-transaction-safety-concurrency--financial-integrity)
- [9. `REALITY FIRST v1.0.11` Transparency & Accountability Layer](#9-reality-first-v1011-transparency--accountability-layer)
- [10. Future Roadmap (`GAP-01`–`08`, External Integrations & `M2`–`M6`)](#10-future-roadmap-gap-0108-external-integrations--m2m6)
- [11. Live Baseline Screenshots (`v0.1.0-rc.1`)](#11-live-baseline-screenshots-v010-rc1)
- [12. Performance Benchmarks (Historical `v0.1.0-rc.1` Baseline)](#12-performance-benchmarks-historical-v010-rc1-baseline)
- [13. Testing Evidence & 5-Job CI/CD Pipeline](#13-testing-evidence--5-job-cicd-pipeline)
- [14. Developer Setup, Scripts & Troubleshooting](#14-developer-setup-scripts--troubleshooting)
- [15. Repository Structure (Complete ASCII Tree)](#15-repository-structure-complete-ascii-tree)
- [16. Demo Access Guide, Release Blockers (`RB-01`–`10`) & Legal Boundaries](#16-demo-access-guide-release-blockers-rb-0110--legal-boundaries)
- [17. Contributing, License & Author](#17-contributing-license--author)

---

## 1. Executive Snapshot & Environment Map

### Exact Repository Metrics (`main` @ `f430295`, post-PR `#24`)

| Dimension | Exact Count / State | Source |
| :--- | :--- | :--- |
| **Prisma Schema** | **`106` models · `91` enums** (`8` hospital `UserRole`s + `2` `PlatformRole`s) | [prisma/schema.prisma](prisma/schema.prisma) |
| **SQL Migrations & Rollbacks** | **`52` migrations** (`#1`–`#52`) · **`34` rollback SQL scripts** (`#53+` eMAR **NOT created**) | [prisma/migrations/](prisma/migrations) · [prisma/sql/](prisma/sql) |
| **Live DB Catalog (`himss2-dev`)** | **`102` `ENABLE+FORCE RLS` tables** · **`173` `CHECK`s** · **`22` sequences** · **`51` pinned DB funcs** · **`32` triggers** · **`26` append-only checks** | [CURRENT_STATE_AUDIT.md](docs/CURRENT_STATE_AUDIT.md) |
| **API Surface** | **`200` `route.ts` files** (`199` non-catchall + `1` catchall; **`17` `/api/platform/*`**) · **`271` HTTP handlers** (`GET:110, POST:142, PUT:0, PATCH:16, DELETE:3`) · **`276` authz matrix pairs × `8` roles** | [src/app/api/](src/app/api) · [docs/openapi.yaml](docs/openapi.yaml) |
| **Application Codebase** | **`41` services** · **`76` `src/lib/` modules** · **`29` validators** · **`55` UI components** · **`59` pages** (`39` dashboard, `3` auth, `5` print, `12` public/platform/transparency) | [src/](src) |
| **Governance & Feature Locks** | **`17/17` `PlatformFeaturePolicy` flags default `false`** · **`38` runtime-gated hospital route files** (`10` safety-critical exemptions) · **`8` owner-only pitch sandboxes** (`GAP-01`–`GAP-08`) | [catalog.ts](src/lib/platform-security/catalog.ts) · [types.ts](src/lib/platform-showcase/types.ts) |
| **Automated Verification** | **`83/83` Vitest (`74` unit + `9` integration = `361` tests)** · **`35` real PG 18 suites** · **`4` Playwright E2E scripts** · **Docker on-prem smoke** · **Tauri Rust `cargo test --locked`** | [tests/](tests) · [.github/workflows/ci.yml](.github/workflows/ci.yml) |
| **Incremental Cloud Spend** | **₹0** (Vercel Hobby + Neon Free Tier + GitHub Actions public repo) | Strict prototype policy |

### Branch & Database Environment Map

| Environment | Branch / Commit | Hosting / Database | Migrations | Status |
| :--- | :--- | :--- | :---: | :--- |
| **Development / Preview** | **`main`** @ `f430295` *(after `v0.8.1` @ `f8a38c1`)* | [himss-portal-git-main-harsh-kumar-g.vercel.app](https://himss-portal-git-main-harsh-kumar-g.vercel.app) · Neon `himss2-dev` (`aws-us-east-1`) | **`52`** | Active prototype (`17/17` flags `false`; `GLOBAL EMERGENCY LOCKDOWN` toggleable via dual approval) |
| **Frozen Baseline** | **`release/production`** @ `06c03ca` (`v0.1.0-rc.1`) | [himss-portal.vercel.app](https://himss-portal.vercel.app) · Neon `production` (`aws-us-east-1`) | **`16`** | **UNTOUCHED & FROZEN** (`47` handlers, `196` tests baseline) |
| **CI Ephemeral** | Every PR / push to `main` | GitHub Actions `postgres:18` service containers | **`52`** | `verify`, `pg-verify`, `browser-verify`, `onprem-docker-verify`, `tauri-rust-verify` |
| **Future Hospital Pilot** | *Not yet provisioned* | Buyer-funded PG `18` in **India `ap-south-1`** or **on-prem Docker** | *TBD after gates* | Blocked on `RB-01`–`RB-10` |

---

## 2. Master System Architecture (Mermaid + ASCII)

### 2.1 Mermaid — Full Platform Architecture (`main` @ `f430295`)

```mermaid
flowchart TB
    subgraph Clients["1. Client & Edge Surfaces"]
        Web["Web Browser (Desktop / Tablet / 375px Mobile)"]
        PWA["Zero-PHI Shell PWA + 5-Lang Access (EN/HI/MR/BN/TA)"]
        Tauri["Tauri 2 Thin Client (Unsigned Demo, Rust Tests)"]
        Kiosk["OPD Kiosk & Waiting Display (/kiosk, /display)"]
    end

    subgraph Edge["2. Edge Security & Transparency Gate (src/proxy.ts)"]
        Headers["128-bit CSP Nonces (zero unsafe-inline)<br/>HSTS · XFO DENY · COOP · CORP · nosniff"]
        CSRF["Origin / Sec-Fetch-Site / Referer Guard<br/>X-Prototype-Mode · robots noindex"]
        RouteGuard["Auth Prefix Redirects (38+ protected paths)<br/>Public Transparency Allowlist"]
    end

    subgraph AuthPlanes["3. Dual Isolated Authentication Domains"]
        HospAuth["Hospital Auth (/login)<br/>__Host-hims_session · User table · TOTP MFA"]
        PlatAuth["Platform Owner Auth (/platform-admin)<br/>__Host-hos_platform_session · PlatformOwner table"]
    end

    subgraph API["4. Next.js 16 App Router API Layer (200 routes / 271 handlers)"]
        HospAPI["Hospital & Public APIs (182 routes)<br/>Zod .strict() · Byte Caps (4KB/64KB) · Idempotency-Key"]
        PlatAPI["Platform Governance & Showcase APIs (17 routes)<br/>/api/platform/* + /api/platform/showcase/*"]
        Catchall["JSON 404 Catchall (/api/[...catchall])"]
    end

    subgraph Gate["5. Runtime Governance & RBAC Layer"]
        FeatGate["assertHospitalFeatureEnabled()<br/>38 route files · 10 safety exemptions<br/>17/17 flags default FALSE"]
        RBAC["8 Hospital UserRoles · 74 Permissions<br/>276 Authz Matrix Pairs · Clinical Redaction"]
    end

    subgraph Services["6. Domain Services (41 modules, src/services/*)"]
        CoreSvc["Core Spine: Patients · Scheduling · Queue<br/>Consultations · Wards/Beds · Billing · Discharge"]
        ClinSvc["Clinical & Ancillary: Safety · MedRec · PRO<br/>Pharmacy · Lab · ICU · Incidents · Continuity"]
        HicSvc["HIC & Privacy: Mental Health (MHCA) · Nutrition<br/>Wellness · DPDP Requests · Break-Glass"]
        ConnSvc["Connected & AI: Affordability · Emergency Ops<br/>Rural · THOTA · FHIR R4 · Local AI · Share Redeem"]
        PlatSvc["Platform Governance & In-Memory Sandboxes<br/>Dual Approval · Kill Switches · GAP-01..08"]
    end

    subgraph Adapters["7. Local Storage & DEMO_NOOP External Boundaries"]
        Vault["Ciphertext-Only IndexedDB Vault<br/>AES-256-GCM (INTAKE_NOTE / VITALS_DRAFT)"]
        Stubs["DEMO_NOOP Guards (Zero Live Outbound)<br/>SMS · WhatsApp · Email · Payments · ABDM · PM-JAY"]
        LocalAI["Air-Gapped Local Ollama Only (/ai-studio)<br/>Zero External LLM PHI Egress"]
    end

    subgraph DB["8. PostgreSQL 18.7 — Three Least-Privilege DB Roles"]
        RoleApp["hims_app (NOBYPASSRLS)<br/>Hospital RLS Rows + 31 Narrow RPCs<br/>0 Platform* Table Grants"]
        RolePlat["hims_platform (NOBYPASSRLS)<br/>6 Non-Clinical Platform* Tables + 14 RPCs<br/>0 Hospital Table Grants (42501 on Patient)"]
        RoleAudit["hims_audit_reader (SELECT-only)<br/>AuditLog + AuditExport Checkpoints"]
        PgCore[("106 Models · 52 Migrations<br/>102 ENABLE+FORCE RLS · 173 CHECKs<br/>51 Pinned Functions · 32 Triggers<br/>SHA-256 Hash Chains (Audit + Platform)")]
    end

    Web & PWA & Tauri & Kiosk --> Edge
    Headers --> CSRF --> RouteGuard
    RouteGuard --> HospAuth & PlatAuth
    HospAuth --> HospAPI
    PlatAuth --> PlatAPI
    RouteGuard --> Catchall
    HospAPI --> FeatGate --> RBAC --> CoreSvc & ClinSvc & HicSvc & ConnSvc
    PlatAPI --> PlatSvc
    CoreSvc & ClinSvc & HicSvc & ConnSvc --> RoleApp
    CoreSvc & ConnSvc --> Stubs
    ConnSvc --> LocalAI
    Web & PWA --> Vault
    PlatSvc --> RolePlat
    RoleApp & RolePlat & RoleAudit --> PgCore
```

### 2.2 ASCII Master Blueprint — Complete Modules, Trust Zones & Boundaries

```text
╔════════════════════════════════════════════════════════════════════════════════════════════════╗
║                       HOSPITALOS — DEMO  (HIMSS Repo · main @ f430295)                         ║
║   REALITY FIRST v1.0.11  │  ₹0 Free-Tier Prototype  │  SYNTHETIC DATA ONLY  │  NO REAL PHI     ║
╠════════════════════════════════════════════════════════════════════════════════════════════════╣
║                                                                                                ║
║  [CLIENTS]  Desktop/Mobile Browser (375/768/1280) · 5-Lang PWA · Kiosk/Display · Tauri 2 App   ║
║             └─ Local Ciphertext-Only IndexedDB Draft Vault (AES-256-GCM, backoff, sync health) ║
║                                               │ HTTPS + __Host- Cookies + Per-Req CSP Nonce    ║
║                                               ▼                                                ║
║  ┌──────────────────────────────────────────────────────────────────────────────────────────┐  ║
║  │ EDGE & TRANSPARENCY GATE  (src/proxy.ts + Reality Shell)                                 │  ║
║  │ • CSP nonces (strict-dynamic) • CSRF Origin/Sec-Fetch-Site/Referer • HSTS / XFO / COOP   │  ║
║  │ • Permanent diagonal DEMO watermark • L1–L4 contextual warnings • 5 Print specimen locks │  ║
║  │ • X-Prototype-Mode & X-Content-SHA256 headers • Clickwrap notice (/login, /book, /kiosk) │  ║
║  └─────────────────────────────────┬──────────────────────────────────┬─────────────────────┘  ║
║                                    │                                  │                        ║
║           ┌────────────────────────▼──────────────┐    ┌──────────────▼─────────────────────┐  ║
║           │  TRUST ZONE A: HOSPITAL APP PLANE     │    │  TRUST ZONE B: PLATFORM CONTROL    │  ║
║           │  Auth: /login · UserRole (8 roles)    │    │  Auth: /platform-admin             │  ║
║           │  Cookie: __Host-hims_session + TOTP   │    │  Cookie: __Host-hos_platform_sess  │  ║
║           │  DB Role: hims_app (NOBYPASSRLS)      │    │  Roles: PLATFORM_OWNER + APPROVER  │  ║
║           │  0 grants on Platform* tables         │    │  DB Role: hims_platform            │  ║
║           └────────────────────────┬──────────────┘    │  0 grants on Patient/Clinical!     │  ║
║                                    │                   │  (42501 / HTTP 401 by architecture)│  ║
║                                    ▼                   └──────────────┬─────────────────────┘  ║
║  ┌─────────────────────────────────────────────────────┐              │                        ║
║  │ RUNTIME FEATURE GATE  (38 route files; 10 exempt)   │◄──────────┤ evaluate_platform_     │  ║
║  │ public.evaluate_platform_feature_gate(feature_key)  │   17/17   │ feature_gate() RPC     │  ║
║  │ Defaults: ALL 17 FLAGS FALSE · Global Lockdown      │  policies │ (read-only boolean)    │  ║
║  └─────────────────────────┬───────────────────────────┘              ▼                        ║
║                            │                       ┌────────────────────────────────────────┐  ║
║                            ▼                       │ PLATFORM CONSOLE & PITCH SANDBOX       │  ║
║  ┌──────────────────────────────────────────────┐  │ • 17 Feature Policies & Kill Switches  │  ║
║  │ DOMAIN MODULES (41 Services · 200 APIs)      │  │ • Dual-Approval Queue (no self-approve)│  ║
║  │                                              │  │ • PlatformAuditChainState (SHA-256)    │  ║
║  │ [CORE SPINE] (Slices 1–5 + Phase 17)         │  │ • /platform-admin/showcase (OWNER ONLY)│  ║
║  │  Patients (UHID, NFKC, Merge) · Doctors      │  │   Pure in-memory, 0 DB writes, 0 PHI:  │  ║
║  │  OPD Scheduling · Hybrid Queue/Kiosk (5-lang)│  │   GAP-01 eMAR      GAP-02 LIS HL7      │  ║
║  │  Consults + Amendments · Wards/Beds (NOWAIT) │  │   GAP-03 H1/X Rx   GAP-04 ED Surge     │  ║
║  │  Integer-Paise Billing · Refunds · Discharge │  │   GAP-05 NCD Reg   GAP-06 Res. Exch.   │  ║
║  │                                              │  │   GAP-07 SOP Lib   GAP-08 DEMO_NOOP    │  ║
║  │ [CLINICAL & ANCILLARY] (Slices 6–10, 16A)    │  └────────────────────────────────────────┘  ║
║  │  Allergies · Vitals · 7-rule DDI · EWS       │                                              ║
║  │  ClinicalAlert · MedRec · PRO · Continuity   │  ┌────────────────────────────────────────┐  ║
║  │  Pharmacy (FEFO, PO/GRN, Recalls, MRP)       │  │ TRUST ZONE C: AUDIT READER PLANE       │  ║
║  │  Lab/LIS (v1→v2, Code 39 SVG, Print)         │  │ DB Role: hims_audit_reader (SELECT)    │  ║
║  │  ICU Flowsheet · Immunizations · IDSP Draft  │  │ Tables: AuditLog + AuditExport only    │  ║
║  │  OT Booking · Blood Bank · Ambulance         │  │ Offline Ed25519 / HMAC Manifest Verify │  ║
║  │                                              │  └──────────────────┬─────────────────────┘  ║
║  │ [HIC, PRIVACY & CONNECTED] (Ph 18–22, 11–17) │                     │                        ║
║  │  MHCA Mental Health RLS · Nutrition/Wellness │                     │                        ║
║  │  DPDP Requests · Break-Glass Dual Approval   │                     │                        ║
║  │  Cost Estimator · PM-JAY Screener · Transfers│                     │                        ║
║  │  Rural Referrals · Incidents · THOTA Logs    │                     │                        ║
║  │  SharedHealthRecordGrant (hash-redeem RPC)   │                     │                        ║
║  │  FHIR R4 Bundle · AbdmConsentRecord · Print  │                     │                        ║
║  │                                              │                     │                        ║
║  │ [AI & OPS INTELLIGENCE] (Slice 15, 16B)      │                     │                        ║
║  │  /ai-studio (Air-gapped Ollama only)         │                     │                        ║
║  │  SQL-free NL Ops Router · Action Board · CSV │                     │                        ║
║  └──────────┬───────────────────────┬───────────┘                     │                        ║
║             │                       │                                 │                        ║
║             ▼                       ▼                                 ▼                        ║
║  ┌─────────────────────┐ ┌──────────────────────────────────────────────────────────────────┐  ║
║  │ EXTERNAL BOUNDARY   │ │ POSTGRESQL 18.7  (106 Models · 91 Enums · 52 Migrations)         │  ║
║  │ (FAIL-CLOSED STUBS) │ │ • 102 ENABLE+FORCE RLS tables (set_config is_local=true)         │  ║
║  │ • SMS / WhatsApp    │ │ • 173 CHECK constraints · 3 partial unique indexes               │  ║
║  │ • Email / OTP       │ │ • 51 search_path-pinned functions · 32 custom triggers           │  ║
║  │ • Razorpay / GSTIN  │ │ • Dual immutable SHA-256 hash chains (Audit + PlatformAudit)     │  ║
║  │ • ABDM M1–M3 / PMJAY│ │ • Demo: Neon us-east-1 (NO India region)                         │  ║
║  │ • TURN/SFU Video    │ │ • Prod Target (post-gates): India ap-south-1 PG 18 / On-Prem     │  ║
║  └─────────────────────┘ └──────────────────────────────────────────────────────────────────┘  ║
╚════════════════════════════════════════════════════════════════════════════════════════════════╝
```

---

## 3. End-to-End Patient, Clinical & Operational Flow

```mermaid
flowchart LR
    P1["1. Register<br/>UHID + NFKC Dedup<br/>pg_advisory_xact_lock"] --> P2["2. Book / Kiosk<br/>5-Lang (EN/HI/MR/BN/TA)<br/>Slot Unique Lock"]
    P2 --> P3["3. Hybrid Queue<br/>Tokens · Priority<br/>Live Display"]
    P3 --> P4["4. Consult & Safety<br/>Allergy · DDI · EWS<br/>ClinicalAlert · Amend"]
    P4 --> P5["5. Ancillary Orders<br/>Lab (Code 39 SVG)<br/>Pharmacy FEFO · HIC"]
    P4 --> P6["6. IPD & Bed Lock<br/>FOR UPDATE NOWAIT<br/>Auto-Bill in Same TX"]
    P5 & P6 --> P7["7. Billing Ledger<br/>INT4 Paise · GST<br/>Idempotency · Refunds"]
    P7 --> P8["8. Discharge Gate<br/>balancePaise == 0<br/>or ADMIN Override"]
    P8 --> P9["9. Continuity & Share<br/>MedRec · PRO · Follow-Up<br/>Token Redeem · FHIR R4"]
    P9 --> P10["10. Print Specimen<br/>5 Marked Templates<br/>(DEMO ONLY Stamps)"]
```

```text
Registration ──► Appointment ──► Queue/Kiosk ──► Consultation ──┬──► Lab / LIS (Code 39, v1→v2)
  (UHID+NFKC)      (IST slot)     (Token/TV)     (Safety/DDI)   ├──► Pharmacy (FEFO, MRP, Recalls)
                                                                ├──► HIC / Mental Health (MHCA RLS)
                                                                └──► IPD Admission (NOWAIT Bed Lock)
                                                                               │
  Print Specimens ◄── Continuity & Share ◄── Discharge Gate ◄── Billing/Refunds┘
  (5 DEMO Stamps)     (MedRec/PRO/FHIR)      (Dues=0 / Ovr)     (INT4 Paise + Idempotency-Key)
```

---

## 4. Complete Feature & Module Matrix (Built vs Partial vs Sandbox vs Planned)

> **Status Key:** `BUILT + CI` (implemented & automated tests pass, *still clinically unvalidated*) · `PARTIAL` (core code exists, real-world gaps remain) · `SANDBOX` (pure in-memory `PLATFORM_OWNER`-only demo in `/platform-admin/showcase`) · `STUB` (`DEMO_NOOP`, zero live external calls) · `NOT BUILT` (no DB tables/workflows yet).

### 4.1 Core Hospital Spine & Security Platform (Always Governed by `hims_app` + `102` `FORCE RLS`)

| Module | Status | Key Capabilities Built | Primary Paths / Evidence |
| :--- | :---: | :--- | :--- |
| **Patients, Identity & Merge** | `BUILT + CI` | Per-year `next_uhid_seq(yr)` (`HIMS-YYYY-NNNNN`), Unicode NFKC + `+91`/`0` dedup (`pg_advisory_xact_lock`), non-destructive merge/unmerge (`PatientMergeLog`) | `patient-service.ts`, `/patients`, `/patients/[id]` |
| **OPD Scheduling, Waitlist & Queue** | `BUILT + CI` | `ScheduleTemplate`, `ScheduleException`, `SlotInstance`, `Room`/`Resource`, `PriorityPolicy`, `QueueSession`/`Token`/`Event`, `WaitlistEntry`, `/kiosk`, `/display/[facilityCode]` | `scheduling-service.ts`, `queue-service.ts`, `/scheduling`, `/queue` |
| **Consultations & Clinical Safety** | `BUILT + CI` | Locked consults + append-only `ConsultationAmendment`, `PatientAllergy`, integer-unit `PatientVital`, 7-rule starter DDI, NEWS2-inspired EWS, `ClinicalAlert` + `ClinicalAlertEvent` | `consultation-service.ts`, `clinical-safety-service.ts`, `/consultations`, `/continuity` |
| **Wards, Beds, IPD & Cleaning** | `BUILT + CI` | `FOR UPDATE NOWAIT` (`55P03`) + CAS bed lock, 1 active admission/bed & patient, bed cleaning turnaround lifecycle | `ward-admission-service.ts`, `/wards`, `/admissions` |
| **Billing, Payments, Refunds & Discharge** | `BUILT + CI` | `INT4` paise math, half-up GST, `NO_CHARGE`, `Idempotency-Key` (`ON CONFLICT DO NOTHING`), `PaymentKind` (`PAYMENT`/`REFUND`), `CREDIT_BALANCE_REQUIRES_REFUND`, dues-gated discharge (`>=10`-char `ADMIN` override), `TariffItem`, `CashDrawerShift`, `InsuranceClaim` | `billing-service.ts`, `discharge-service.ts`, `/billing`, `/billing/masters`, `/discharges` |
| **EHR Conditions, Meds & Documents** | `BUILT + CI` | `PatientCondition`, `ActiveMedication`, `PatientDocument`, `MedicationReconciliation`, `PatientReportedOutcome`, `FollowUpReminder`, longitudinal journey timeline (stages/filters/pagination) | `ehr-document-service.ts`, `patient-journey-service.ts`, `continuity-safety-service.ts`, `/follow-ups` |
| **HIC & Mental Health (`MHCA 2017`)** | `BUILT + CI` | `PractitionerCredential`, `CareService`/`Referral`/`Consent`/`Plan`, `DietaryAssessment`, `PhysioYogaAssessment`, `GroupSession`, `WellnessAssessment`, segregated `MentalHealthNote` RLS + `MentalHealthAccessGrant` + dual-approval `BreakGlassRequest` | `hic-service.ts`, `mental-health-service.ts`, `/hic/*` |
| **Auth, MFA, Privacy & Audit** | `BUILT + CI` | `bcryptjs`, protocol-gated `__Host-` JWT + `sessionVersion`, atomic `reserveLoginAttempt`, versioned AES-256-GCM/HKDF TOTP MFA + recovery codes, password reset, `PRIVACY_OFFICER` zero-clinical-read RLS, `DataPrincipalRequest` (DPDP), dual SHA-256 hash-chained `AuditLog` + `Ed25519` export + `X-Content-SHA256` | `mfa-service.ts`, `password-reset-service.ts`, `/settings/security`, `/privacy-requests`, `/audit-logs` |
| **Platform Owner Control Plane (`TASK 002.1`)** | `BUILT + CI` | Isolated `hims_platform` DB role, `__Host-hos_platform_session`, `17` deny-by-default `PlatformFeaturePolicy` rows, `PlatformGlobalLockdown`, dual-approval queue (`PLATFORM_OWNER` ≠ `PLATFORM_SECURITY_APPROVER`), `PlatformAuditChainState`, safe CLI `scripts/provision-platform-owner.ts` | `platform-governance-service.ts`, `/platform-admin`, `/api/platform/*` |
| **5 Print Specimen Routes** | `BUILT + CI` | Document-specific synthetic specimen watermarks (`NOT A VALID PRESCRIPTION`, `NOT A VALID TAX INVOICE`, `NOT A DISCHARGE ORDER`, `NOT A LEGAL CONSENT FORM`, `NOT A DIAGNOSTIC REPORT`) | `/print/bills/[id]`, `/print/consultations/[id]`, `/print/discharges/[id]`, `/print/consents/[id]`, `/print/lab/[id]` |

### 4.2 All 17 Governed HospitalOS 3.0 Capabilities (`src/lib/platform-security/catalog.ts`)

> All **`17/17`** keys start **strictly `false` (deny-by-default)** in `PlatformFeaturePolicy` on `himss2-dev`. `38` hospital API route files call `assertHospitalFeatureEnabled(...)` (`10` safety-critical/care-continuity exemptions remain ungated so active care/logout/safety isn't bricked).

| Code | `featureKey` | Risk | Status | Required Gates |
| :--- | :--- | :---: | :---: | :--- |
| `INNOV-01` | `clinical_safety_engine` | `CRITICAL` | `BUILT + CI` *(unvalidated)* | `RB-01`, `RB-03` |
| `INNOV-02` | `digital_nursing_emar` | `CRITICAL` | `SANDBOX` (`GAP-01`; **no `#53+` migration**) | `RB-01`, `M3-EMAR-SPEC` |
| `INNOV-03` | `pharmacy_supply_chain` | `CRITICAL` | `PARTIAL` *(FEFO/PO/GRN/MRP built; `GAP-03` sandbox)* | `RB-01`, `RB-04` |
| `INNOV-04` | `lis_laboratory` | `HIGH` | `PARTIAL` *(orders/v1→v2/Code 39 built; `GAP-02` sandbox)* | `RB-01`, `RB-07` |
| `INNOV-05` | `ai_documentation_copilot` | `CRITICAL` | `PARTIAL` *(air-gapped Ollama `/ai-studio` only)* | `RB-01`, `RB-03` |
| `INNOV-06` | `abdm_fhir_interoperability` | `HIGH` | `PARTIAL` + `STUB` *(FHIR R4 export; no live NHA cert)* | `RB-04`, `RB-07` |
| `INNOV-07` | `smart_hospital_ops` | `MEDIUM` | `PARTIAL` *(Action Board, KPIs, zero-PHI Ops CSV)* | `RB-06` |
| `INNOV-08` | `telemedicine_rpm` | `HIGH` | `PARTIAL` + `STUB` *(external HTTPS launcher only)* | `RB-01`, `RB-04`, `RB-07` |
| `INNOV-09` | `revenue_insurance_pmjay` | `HIGH` | `PARTIAL` + `STUB` *(estimates/claims/screener; no EDI)* | `RB-04`, `RB-07` |
| `INNOV-10` | `patient_family_companion` | `HIGH` | `PARTIAL` *(5-lang `/book`/`/kiosk`/`/shared-record`; `GAP-08`)* | `RB-04`, `RB-05` |
| `INNOV-11` | `emergency_disaster_coord` | `CRITICAL` | `PARTIAL` *(ambulance/transfer/blood/THOTA; `GAP-04` sandbox)* | `RB-01`, `RB-04`, `RB-07` |
| `INNOV-12` | `population_health_ncd` | `HIGH` | `PARTIAL` *(conditions/immunization/IDSP; `GAP-05` sandbox)* | `RB-01`, `RB-04` |
| `BRK-A` | `universal_health_timeline` | `HIGH` | `BUILT + CI` *(single-hospital; ABDM import pending)* | `RB-01`, `RB-04`, `RB-07` |
| `BRK-B` | `hospital_resource_exchange` | `HIGH` | `SANDBOX` (`GAP-06`, TTL zero-PHI feed) | `RB-02`, `RB-04` |
| `BRK-C` | `ai_ops_agent` | `HIGH` | `BUILT + CI` *(SQL-free deterministic NL router)* | `RB-02`, `RB-03` |
| `BRK-D` | `clinical_knowledge_engine` | `CRITICAL` | `SANDBOX` (`GAP-07`, versioned SOP library) | `RB-01`, `RB-03` |
| `BRK-E` | `low_connectivity_india` | `MEDIUM` | `PARTIAL` *(PWA shell, AES-256-GCM vault, unsigned Tauri)* | `RB-02`, `RB-09` |

---

## 5. Phase-by-Phase & Slice-by-Slice Evolution (`#1`–`#52` + Gated `#53+`)

```mermaid
flowchart LR
    M1["#1–#16<br/>Core HMS, Security<br/>& Audit Chains<br/>(FROZEN PROD BASELINE)"] --> M2["#17–#28<br/>Multi-Tenant RLS,<br/>OPD/Queue/Safety,<br/>Phase 17 Hardening"]
    M2 --> M3["#29–#32<br/>Track 3 Auth:<br/>TOTP MFA & Reset"]
    M3 --> M4["#33–#38<br/>HIC / MHCA, 8 Roles,<br/>EHR Docs & Print"]
    M4 --> M5["#39–#45<br/>Slices 6–15: Rx, Lab,<br/>Rev, Tele, Ops, AI"]
    M5 --> M6["#46–#51<br/>Slices 16–17: Safety,<br/>Afford, Rural, Share"]
    M6 --> M7["#52 + M3 + Showcase<br/>TASK 002.1 Control Plane<br/>(main @ f430295)"]
    M7 -.->|"UNAUTHORIZED<br/>Needs M2+M3 Sign-off"| M8["#53+ (GATED)<br/>eMAR · H1/X · LIS HL7<br/>ED Surge · NCD · Exch"]
```

| Migrations / Wave | Phase / Slice | Key Engineering Delivered | Status |
| :---: | :--- | :--- | :---: |
| **`#1`–`#8`** | **Foundation, E1, Gate 3 & Milestones 01–02** | Core schema, `12` financial `CHECK`s, `AuditLog` immutability trigger, `sessionVersion`, `LoginAttempt`, NFKC dedup, `7` `EXPLAIN` indexes, `Idempotency-Key`, `hims_app` / `hims_audit_reader` separation | `FROZEN PROD` + `CI` |
| **`#9`–`#16`** | **Batch 1 & Increment 2 (`v0.1.0-rc.1`)** | Per-year sequences (`next_uhid_seq`/`next_bill_seq`), `NO_CHARGE`, `AuditExport`, `PaymentKind` (`PAYMENT`/`REFUND`), `AuditChainState` + serialized non-rewinding SHA-256 chain trigger | `FROZEN PROD` (`06c03ca`) |
| **`#17`–`#21`** | **Multi-Tenant RLS & Slices A–E** | Org/facility/dept RLS, OPD scheduling & capacity, hybrid token queue/kiosk, 5-lang patient access, allergies/vitals/waitlist | `himss2-dev` + `CI` |
| **`#22`–`#28`** | **Phase 17.1–17.3d & Batch E2** | Audit v2 integrity, cross-org user checks, OTP/consent hardening, active-doctor & facility membership checks | `himss2-dev` + `CI` |
| **`#29`–`#32`** | **Track 3 Auth & MFA Hardening (`F-01`–`F-10`)** | TOTP MFA (versioned AES-256-GCM/HKDF keyring), recovery codes, password reset tokens, challenge replay lockout | `himss2-dev` + `CI` |
| **`#33`–`#36`** | **HIC Phases 18–22** | `PractitionerCredential`, Nutrition/Dietetics, Yoga/Physio/Naturopathy, Group Sessions, `MentalHealthNote` restrictive RLS, care-plan reviews | `himss2-dev` + `CI` |
| **`#37`–`#38`** | **Slices 1–5 (`v0.3.0`–`v0.4.0`)** | On-prem Docker CI, 5 print views, `8` granular `UserRole`s (`PRIVACY_OFFICER` zero clinical read), EHR conditions/meds/documents lifecycle, starter intelligence | `himss2-dev` + `CI` |
| **`#39`–`#43`** | **Slices 6–10 (`PR #13`)** | Pharmacy FEFO/PO/GRN/dispense, Lab/LIS orders & v1→v2 results, tariff/insurance/cash-shift masters, telemedicine launcher, OT/blood/ambulance/ICU/surveillance | `himss2-dev` + `CI` |
| **`#44`–`#45`** | **Slices 11–15 (`REALITY FIRST` era)** | Field drafts, DPDP requests, break-glass dual approval, integration outbox, ABDM consent records, air-gapped `/ai-studio` (`AiDraftReview`), follow-up reminders | `himss2-dev` + `CI` |
| **`#46`–`#49`** | **Slices 16A & 16B** | `ClinicalAlert` + event log, `MedicationReconciliation`, `PatientReportedOutcome`, cost estimates (paise), `AssistanceApplication` (requested/approved/disbursed), `EmergencyTransfer`, bed cleaning, Action Board | `himss2-dev` + `CI` |
| **`#50`–`#51`** | **Slice 17 + Tier 1/2 (`PR #14`–`#16`)** | Rural referrals, `ClinicalIncident`, HMAC blood donors, THOTA `OrganReferralLog`, `SharedHealthRecordGrant` + narrow hash-redeem RPC, `ISO/IEC 16388 Code 39` barcode, encrypted IndexedDB vault, OpenAPI 3.1 parity, `REALITY FIRST v1.0.11` | `himss2-dev` + `CI` |
| **`#52`** | **`TASK 002.1` (`PR #18`, `v0.7.0`)** | `8` `Platform*` models, `hims_platform` DB role, `14` governance RPCs, `17/17` deny-by-default flags, `38` runtime-gated route files, `PlatformAuditChainState`, dual-approval engine | `himss2-dev` + `CI` |
| *Zero-mig* | **M3, Showcase, CLI & Sync (`PR #19`–`#24`)** | Timeline filters/pagination, offline vault backoff/sync health, zero-PHI ops CSV, `GAP-01`–`08` owner-only showcase, provisioning CLI, approval UI, 375px overflow fix, Pitch Kit + README sync | `main` @ `f430295` (`5/5` CI) |
| **`#53+`** | **Candidate Clinical Waves (`GAP-01`–`07`)** | Closed-loop 10-step eMAR (`#53+`), Pharmacy H1/X (`#54`), LIS HL7 (`#55`), ED Surge (`#56`), NCD (`#57`), Resource Exchange (`#58`), SOP Library (`#59`) | **UNAUTHORIZED / GATED** |

---

## 6. Three-Layer Zero-Trust Security, Dual Auth Planes & RBAC

```mermaid
flowchart TD
    Req["Incoming Request"] --> EdgeSec["CSP Nonce + Origin/CSRF Guard + X-Prototype-Mode"]
    EdgeSec --> Split{"Target Surface?"}

    Split -->|"/platform-admin* or /api/platform/*"| POAuth["Platform Session (__Host-hos_platform_session)<br/>hims_platform DB Role"]
    POAuth -->|"Missing / Invalid"| P401["401 Unauthorized"]
    POAuth -->|"Showcase route + Not PLATFORM_OWNER"| P403["403 Forbidden (APPROVER blocked too)"]
    POAuth -->|"Valid Governance Op"| DualCheck["Dual-Approval Check (requester != approver)<br/>-> PlatformAuditChainState (SHA-256)"]

    Split -->|"/api/patients, /dashboard, Hospital APIs"| HAuth["Hospital Session (__Host-hims_session)<br/>hims_app DB Role (0 Platform* Grants)"]
    HAuth -->|"Invalid / Revoked sessionVersion"| H401["401 Unauthorized"]
    HAuth -->|"PLATFORM_OWNER cookie here"| H401
    HAuth --> Gate["evaluate_platform_feature_gate()"]
    Gate -->|"Flag FALSE or Lockdown ON"| H503["403 / 503 Feature Locked (Fail-Closed)"]
    Gate -->|"Allowed or Safety-Exempt"| RoleCheck["8-Role RBAC (74 Permissions) + Tenant RLS"]
    RoleCheck -->|"Cross-tenant / Uninvolved"| H403["403 / 0 Rows (PG FORCE RLS)"]
```

### Hospital Role Summary (`8` `UserRole`s × `74` Permissions, Enforced in `tests/integration/authz-matrix.test.ts` — `276` Pairs)

| Role | Core Permitted Scope | Hard Architectural Denials |
| :--- | :--- | :--- |
| **`ADMIN`** | Users, doctors, wards, facility settings, reports, audit logs, refunds, `>=10`-char discharge override | No `PLATFORM_OWNER` ops; no standing `MentalHealthNote` read without active grant |
| **`RECEPTION`** | Patient reg/merge, OPD booking, queue, admissions, billing/payments, settled discharge | Clinical consultation notes redacted (`{ redacted: true }`); no refunds / override / `AuditLog` |
| **`DOCTOR`** | Own OPD queue, care-scoped patients/admissions, consultations, prescriptions, lab orders, clinical alerts | Zero billing/refunds/peer-doctor patient lists; no `MentalHealthNote` without grant |
| **`NURSE`** | Vitals, allergies, ICU flowsheets, queue ops, inpatient read views (eMAR **not yet built**) | No billing/refunds, user admin, or `MentalHealthNote` |
| **`PHARMACIST`** | Pharmacy catalog, PO/GRN, FEFO dispense, recalls, generic MRP lookup | No billing override, consult authoring, or `MentalHealthNote` |
| **`LAB_TECH`** | Lab orders, specimen processing, v1→v2 results, Code 39 barcode print, critical alerts | No prescribing, billing override, or `MentalHealthNote` |
| **`BILLING_CLERK`** | Tariffs, bills, payments, insurance claims, cash drawer shifts | Clinical notes redacted; no prescribing, user admin, or `MentalHealthNote` |
| **`PRIVACY_OFFICER`** | DPDP `DataPrincipalRequest`, break-glass governance audit, `AuditLog` review | **Zero standing clinical-record or `MentalHealthNote` read permission** (verified in PG 18 RLS tests) |
| **`PLATFORM_OWNER`** *(separate table)* | `/platform-admin`, 17 feature toggles, lockdown requests, `/platform-admin/showcase` (`GAP-01`–`08`) | **Zero hospital patient-chart access** (`401` on `/api/patients`; `42501` in PG on `"Patient"`) |
| **`PLATFORM_SECURITY_APPROVER`** *(separate table)* | Second-approver sign-off on dual-approval governance requests | Cannot self-approve; **`403` on `/platform-admin/showcase`** |

---

## 7. Database Architecture, RLS & Structural Invariants

### Three-Role PostgreSQL 18 Separation (Verified on `himss2-dev` via `verify-privileges.ts --require-platform-role`)

| DB Role | Flags | Table Grants | Narrow `SECURITY DEFINER` RPCs |
| :--- | :--- | :--- | :---: |
| **`hims_app`** | `NOBYPASSRLS`, `NOSUPERUSER` | Tenant-scoped hospital tables (**`0` `Platform*` grants**) | **`31`** (incl. read-only `evaluate_platform_feature_gate`) |
| **`hims_platform`** | `NOBYPASSRLS`, `NOSUPERUSER` | **`6` non-clinical `Platform*` tables** (**`0` hospital grants** — `42501` on `"Patient"`) | **`14`** (governance, MFA, session, dual approval) |
| **`hims_audit_reader`** | `NOBYPASSRLS`, `NOSUPERUSER` | `SELECT` strictly on `AuditLog` & `AuditExport` | **`0`** |

- **`102` `ENABLE + FORCE ROW LEVEL SECURITY` tables** — `withTenantTransaction` & `withMentalHealthTransaction` set GUCs exclusively via `set_config(..., is_local = true)` so PgBouncer transaction pooling resets tenant state automatically on `COMMIT`/`ROLLBACK`.
- **Intentionally non-RLS system tables:** `AuditChainState` (`0` `hims_app` grants), `PlatformAuditChainState`, `_prisma_migrations`, and `LoginAttempt` (pre-auth rate-limit buckets, zero PHI).
- **Tamper-Evident Dual Hash Chains:** Both `AuditLog` (`trg_audit_log_seal_chain`, serialized `NEW."seq"`) and `PlatformAuditEvent` (`PlatformAuditChainState`) seal SHA-256 hash links inside `SECURITY DEFINER` triggers with pinned `search_path=public, pg_temp` (`51/51` DB functions pinned). Offline bundles verify via `Ed25519` / `HMAC` (`npm run audit:verify`).
- **Key Core Indexes & `CHECK`s (`173` total):**
  - `uniq_doctor_active_appointment_slot`, `uniq_active_admission_bed`, `uniq_active_admission_patient`
  - `BillItem`, `Bill`, `Payment` (`INT4` paise formulas, `Payment_refund_reason_required`, `Payment_billId_idempotencyKey_key`), `Discharge.overrideReason >= 10 chars`
  - Per-year lock-free sequences (`uhid_2026..2035_seq`, `bill_2026..2035_seq`) via `next_uhid_seq(int)` / `next_bill_seq(int)`

---

## 8. Transaction Safety, Concurrency & Financial Integrity

### 8.1 Bed Allocation Contention (`FOR UPDATE NOWAIT` + CAS)

```mermaid
sequenceDiagram
    participant C1 as Client 1 (Patient A)
    participant C2 as Clients 2..8 (Patients B..H)
    participant Svc as createAdmission()
    participant DB as PostgreSQL 18 (Bed GW-101)

    par 8 Simultaneous Admission Requests
        C1->>Svc: POST /api/admissions (bedId = GW-101)
        C2->>Svc: POST /api/admissions (bedId = GW-101)
    end
    Svc->>DB: C1: SELECT ... FOR UPDATE NOWAIT
    DB-->>Svc: C1 holds lock
    Svc->>DB: C2..C8: SELECT ... FOR UPDATE NOWAIT
    DB-->>Svc: Immediate SQLSTATE 55P03
    Svc-->>C2: Fast 409 BED_NOT_AVAILABLE (0 x 500 timeout)
    Svc->>DB: C1: CAS Bed (AVAILABLE -> OCCUPIED) + Admission + Bill + AuditLog
    DB-->>Svc: Commit (uniq_active_admission_bed)
    Svc-->>C1: 201 Created
```

### 8.2 Financial Integrity Pipeline (`INT4` Paise + Half-Up GST + Idempotency)

```mermaid
flowchart LR
    Items["BillItem Writes<br/>qty * unitPricePaise"] --> Lock["lockBillForUpdate<br/>(Bill -> Admission -> Bed)"]
    Adj["Adjustments / Payments / Refunds<br/>Idempotency-Key (ON CONFLICT DO NOTHING)"] --> Lock
    Lock --> Recalc["recalculateBillInTx()<br/>INT4 Half-Up Tax + Credit Guard"]
    Recalc --> Check["173 SQL CHECKs<br/>NO_CHARGE · Refund Reason"]
    Check --> Dis{"processDischarge()"}
    Dis -->|"balancePaise == 0"| Ok["DISCHARGED + Bed AVAILABLE"]
    Dis -->|"balance > 0, Non-Admin"| Blk["409 OUTSTANDING_DUES_BLOCKED"]
    Dis -->|"balance > 0, ADMIN + >=10-char"| Ovr["Audited Override + Bed AVAILABLE"]
```

- **Pure Integer Arithmetic ([src/lib/money.ts](src/lib/money.ts)):** Zero float currency math; GST = `Math.floor((taxablePaise * taxRateBps + 5000) / 10000)`; Zod caps line items against `INT4` overflow (`2,147,483,647` max).
- **Retry-Safe `Idempotency-Key`:** Bare `INSERT ... ON CONFLICT ("billId", "idempotencyKey") DO NOTHING` eliminates `25P02` aborted TXs (`200 OK` replay vs `409 IDEMPOTENCY_CONFLICT`). Paid-bill downward edits fail closed (`409 CREDIT_BALANCE_REQUIRES_REFUND`).

---

## 9. `REALITY FIRST v1.0.11` Transparency & Accountability Layer

Every screen, API export, and print output discloses its exact evidence status and limits directly inside the product:

1. **Universal `DEMO` Identity:** CSS-only diagonal `DEMO` background watermark (CSP-safe), persistent top reality ribbon linking to `/transparency`, and neutral `HospitalOS — DEMO` non-affiliation notice.
2. **4-Tier Contextual Warnings (`L1`–`L4`):** Informational (`/login`, `/dashboard`) → Caution (`/billing`, `/audit-logs`) → Safety-Critical (`/pharmacy`, `/lab`, `/consultations`, `/telemedicine`, `/hic/mental-health`) → Prohibited Reliance (`/book`, `/kiosk`, `/queue/*`, `/display/*`).
3. **5 Print Specimen Watermarks:** Document-specific non-validity stamps on bills, prescriptions, discharge summaries, consents, and lab reports.
4. **Server-Side Enforcement (Not Cosmetic):** `isDemoExternalDispatchBlocked()` forces `DEMO_NOOP` on SMS/WhatsApp/email/OTP whenever `DEMO_BLOCK_EXTERNAL_INTEGRATIONS=true` or `VERCEL_ENV=preview`, with zero bypass flags; `X-Prototype-Mode` + `X-Content-SHA256` headers; unchecked clickwrap on `/login`, `/book`, `/kiosk`; `robots.ts` `noindex` (never treated as auth).
5. **Public Evidence Pages:** `/transparency`, `/known-limitations`, `/security`, `/legal` (explicitly marked `UNREVIEWED_DRAFT_REQUIRES_COUNSEL`).

---

## 10. Future Roadmap (`GAP-01`–`08`, External Integrations & `M2`–`M6`)

### 10.1 Genuine Missing Modules (`GAP-01`–`GAP-08` — Currently Owner-Only Sandboxes, Zero DB Writes)

| Gap | Proposed Module | Candidate Mig. | What the Sandbox Simulates Today (`/platform-admin/showcase`) | External Gate Before Coding / Launch |
| :---: | :--- | :---: | :--- | :--- |
| **`GAP-01`** | **Closed-Loop Digital Nursing & eMAR** | **`#53+`** *(UNAUTHORIZED)* | 10-step bedside state machine, 2-ID match, dual-witness high-alert rule, offline `ADMINISTERED` block | Clinician sign-off on [EMAR_CANDIDATE_SPEC_PRE_M53.md](docs/clinical/EMAR_CANDIDATE_SPEC_PRE_M53.md) + `CH-18`–`CH-22` |
| **`GAP-02`** | **LIS Rejection, SLA & HL7 v2 Parser** | `#55` *(not created)* | Specimen rejection codes, tiered critical-value SLA ladder, read-only `ORU^R01` parser | NABL review, real analyzer HL7/ASTM validation |
| **`GAP-03`** | **Pharmacy Transfers & Schedule H1/X** | `#54` *(not created)* | Recall/expiry-locked inter-facility transfers & dual-sign narcotic register | Licensed pharmacist SOP + D&C Rules legal check |
| **`GAP-04`** | **ED ESI Triage & Disaster Surge Mode** | `#56` *(not created)* | Configurable acuity queue, temporary disaster IDs & surge capacity | ED clinician validation + 108/112 MOU |
| **`GAP-05`** | **Diabetes & Hypertension NCD Registries** | `#57` *(not created)* | Consent-bound HbA1c/BP stratification & recall queue (`DEMO_NOOP`) | Clinical thresholds + TRAI-DLT messaging |
| **`GAP-06`** | **Zero-PHI Hospital Resource Exchange** | `#58` *(not created)* | Aggregate ICU/ventilator/blood feed with TTL staleness guard | Partner MOUs + cross-org VAPT |
| **`GAP-07`** | **Clinical Protocol & Evidence Library** | `#59` *(not created)* | Immutable versioned SOPs with named owner & hard expiry banner | Licensed guideline rights + medical director approval |
| **`GAP-08`** | **Integration Contract Harnesses (`DEMO_NOOP`)** | *Adapter contracts* | HMAC-SHA256 payment webhook, ABDM M1–M3 consent, TRAI-DLT/WhatsApp, TURN/SFU, DPDP SLA, caregiver proxy | NHA ABDM/PM-JAY cert, payment KYC, TRAI-DLT, TURN/SFU, India PG 18 |

### 10.2 Sequencing to Real-Hospital Pilot (`M2` → `M6`)

```text
  [NOW: M1+ COMPLETE @ f430295]
    52 migrations · 102 FORCE RLS · 5/5 CI · TASK 002.1 · GAP-01..08 Pitch Sandbox · ₹0 spend
                │
                ▼
  [M2 — Clinical Validation (RB-01)]
    Practicing doctors, nurses & pharmacists evaluate 16 workflows & CH-01..CH-17 (+ CH-18..22)
                │
                ▼
  [M3 — Independent Assurance (RB-02..RB-05, RB-08)]
    Signed VAPT · CDSCO MDSW + DPDP/MHCA/THOTA counsel · Trademark · Replace RB-05 contact
                │
                ▼
  [M4 — Authorized Engineering (Migration #53+ eMAR, small PRs A1..A6)]
    Only AFTER signed M2/M3 approvals — never bulk-built ahead of validation
                │
                ▼
  [M5 — Buyer-Funded India Infra & Certs (RB-06, RB-07, RB-09, RB-10)]
    PG 18 in ap-south-1 (Mumbai) or On-Prem · 180-day WORM SIEM · DR drill · ABDM/PM-JAY · Signed installers
                │
                ▼
  [M6 — Controlled Single-Hospital Pilot]
    Baseline vs pilot metrics (duplicate rate, 10-step eMAR, critical lab SLA, expiry waste, OPD wait)
```

---

## 11. Live Baseline Screenshots (`v0.1.0-rc.1`)

Captured from the frozen **`v0.1.0-rc.1`** baseline ([himss-portal.vercel.app](https://himss-portal.vercel.app)). For the newer `HospitalOS — DEMO` watermarked UI, `/transparency`, `/platform-admin`, and `/platform-admin/showcase`, open the **`main` Preview** deployment ([himss-portal-git-main-harsh-kumar-g.vercel.app](https://himss-portal-git-main-harsh-kumar-g.vercel.app)).

| Screen | Route & Clinical Focus | Preview |
| :--- | :--- | :--- |
| **1. Authentication & Role Demo** | `/login` — Role-scoped sign-in & `?next=` open-redirect guard | ![Login & RBAC](docs/screenshots/01-login-rbac.png) |
| **2. Operations Dashboard** | `/dashboard` — Live IST metrics, OPD queue & IPD table | ![Hospital Operations Dashboard](docs/screenshots/02-dashboard-overview.png) |
| **3. Patient Journey Timeline** | `/patients/[id]` — 6-stage `JourneyRail` spine | ![Patient Journey Timeline](docs/screenshots/03-patient-journey-timeline.png) |
| **4. OPD Appointments** | `/appointments` — 30-min IST slots & DB unique lock | ![OPD Appointments](docs/screenshots/04-opd-appointments.png) |
| **5. IPD Bed Allocation** | `/admissions` — `BedPickerBoard` (`FOR UPDATE NOWAIT` + CAS) | ![IPD Admissions & Bed Board](docs/screenshots/05-ipd-bed-board.png) |
| **6. Billing & Payments Ledger** | `/billing/[id]` — Integer-paise INR, GST & payment history | ![Billing Ledger](docs/screenshots/06-billing-ledger.png) |
| **7. Discharge Gate** | `/discharges` — `409` dues enforcement & `ADMIN` override | ![Discharge Gate](docs/screenshots/07-discharge-gate.png) |

---

## 12. Performance Benchmarks (Historical `v0.1.0-rc.1` Baseline)

> Preserved empirical measurements from the `16`-migration `v0.1.0-rc.1` baseline (`23,172` post-opt requests, isolated PG 18.6 under `hims_app`, documented in [PERFORMANCE_LAB_REPORT.md](docs/performance/PERFORMANCE_LAB_REPORT.md)). Re-benchmarking against `52` migrations is queued under `M5` on target India `ap-south-1` infrastructure.

- **Stepped Load (`10 → 25 → 50 → 100 → 150` VUs):** **`0.00%` `5xx`**, `50`-VU `p99` dropped from `1,195 ms` to **`264.64 ms`**.
- **Contention Storms:** `50`-way payment idempotency storm & `30`-way bed `NOWAIT` race → **`1` winner, fast `409` rejections, `0` internal `500` timeouts**.
- **Omitted `pg_trgm` GIN Indexes:** Intentionally skipped after `5,000`-row benchmarks showed a `2.9x` insert slowdown (`0.10 ms → 0.29 ms`) with Postgres still picking `Seq Scan`.

---

## 13. Testing Evidence & 5-Job CI/CD Pipeline

```mermaid
flowchart LR
    PR["Push / PR to main"] --> J1["verify (Node 22)<br/>typecheck · lint · 83 Vitest (361)<br/>next build · audit:deps allowlist"]
    PR --> J2["pg-verify (postgres:18)<br/>52 migrations · drift diff · RLS/objects<br/>privileges · 2x 35 PG suites · audit verify<br/>rollback integrity drills"]
    PR --> J3["browser-verify (postgres:18)<br/>hims_app build · 4 Playwright E2E scripts<br/>375/768/1280 · CSP · WCAG · invariants"]
    PR --> J4["onprem-docker-verify<br/>Non-root Dockerfile.onprem build + smoke"]
    PR --> J5["tauri-rust-verify<br/>cargo test --locked (Tauri 2 thin client)"]
    J1 & J2 & J3 & J4 & J5 --> Gate{"main-only release job"}
    Gate -.->|"MIGRATION_DATABASE_URL absent<br/>(prod stays frozen @ 16)"| Hold["WAITING / HELD"]
```

- **Latest `main` CI (`f430295`):** [Run `51938099990`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51938099990) — **`verify` PASS · `pg-verify` PASS · `browser-verify` PASS · `onprem-docker-verify` PASS · `tauri-rust-verify` PASS** (`pg-staging` skipped; `release` left pending/untouched).
- **Test Breakdown:** `74` unit files + `9` integration files (`361/361` tests, incl. `authz-matrix.test.ts` `276 × 8` roles, `openapi-spec.test.ts`, `reality-first.test.ts`, `platform-showcase-auth.test.ts`) · `35` unmocked PG 18 suites · `4` Playwright E2E scripts (`verify_browser_e2e.py`, `verify_hindi_responsive.py`, `verify_slices6_17_ui.py`, `verify_track3_ui.py`).

---

## 14. Developer Setup, Scripts & Troubleshooting

### Local Quickstart (Docker Compose PG on Port `55432`)

```bash
git clone https://github.com/HarshkumarG007/HIMSS.git
cd HIMSS
npm install
cp .env.example .env          # PowerShell: Copy-Item .env.example .env
# Populate DATABASE_URL, AUTH_SECRET (>=32 chars), DEFAULT_TAX_RATE_BPS=500
docker compose up -d          # Starts postgres on localhost:55432
npx prisma generate
npx prisma migrate deploy     # Applies all 52 migrations locally
npm run verify:pg-objects     # Read-only catalog verification
npx prisma db seed            # Synthetic baseline (no hardcoded prod passwords)
npm run dev                   # http://localhost:3000
```

### Exact `package.json` Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` / `start` | Start dev or compiled production server |
| `npm run build` / `build:webpack` | `prisma generate && next build` (use `build:webpack` on restricted Windows NTFS shells) |
| `npm run typecheck` / `lint` / `test` | Strict TS, ESLint, and `83`-file Vitest suite (`npm run test:watch` for dev) |
| `npm run test:pg` | `35` unmocked real PostgreSQL 18 concurrency, RLS, security & privilege suites |
| `npm run test:e2e:browser` | Playwright Chromium E2E, `375`/`768`/`1280` responsive & WCAG suite (`verify_browser_e2e.py`) |
| `npm run verify:pg-objects` / `verify:privileges` | Read-only verification of `102` `FORCE RLS` tables, `173` `CHECK`s, `51` funcs, `32` triggers & role matrix |
| `npm run db:privileges:apply` | Apply least-privilege grants (`hims_app`, `hims_platform`, `hims_audit_reader`) as owner |
| `npm run audit:export` / `audit:verify` / `audit:verify:exports` | Signed SHA-256 JSONL audit export & offline verification |
| `npm run verify:audit-scale` / `verify:credentials` / `verify:invariants` | `5,000`-row export scale check, practitioner hygiene, DB bed/bill/hash-chain invariants |
| `npm run audit:deps` | Fail-closed expiring dependency vulnerability gate ([audit-allowlist.json](audit-allowlist.json)) |
| `npm run perf:local` / `perf:run` / `verify:e2e` | Local performance harness & 8-step live workflow check |
| `npm run db:reset-demo` | **DESTRUCTIVE** local reset (requires `ALLOW_DEMO_RESET=true`, blocks production hosts) |
| `npx tsx scripts/provision-platform-owner.ts` | Out-of-band non-prod `PLATFORM_OWNER` / `PLATFORM_SECURITY_APPROVER` enrollment (`CONFIRM_NON_PRODUCTION_PLATFORM_OWNER=yes`, `--target-host`, `--out-file` outside repo) |

---

## 15. Repository Structure (Complete ASCII Tree)

```text
HIMSS/
├── .github/workflows/ci.yml        # 5-job CI (verify, pg-verify, browser-verify, onprem-docker-verify, tauri-rust-verify)
├── deploy/onprem/                  # Non-root Dockerfile.onprem & hospital LAN template
├── src-tauri/                      # Tauri 2 unsigned thin client + Rust unit tests
├── public/                         # Zero-PHI shell PWA manifest & icons
├── prisma/
│   ├── schema.prisma               # 106 models, 91 enums
│   ├── migrations/                 # 52 SQL migrations (#1 init → #52 task002_platform_owner_governance)
│   ├── sql/                        # privilege-separation.sql + 34 rollback-*.sql scripts
│   └── seed-data.ts / seed.ts      # Synthetic baseline (env-sourced passwords; zero hardcoded prod secrets)
├── scripts/                        # 21 operational, audit, invariant, provisioning & cutover scripts
├── tests/
│   ├── unit/                       # 74 Vitest suites
│   ├── integration/                # 9 suites (incl. 276×8 authz-matrix & platform-showcase-auth)
│   ├── pg/                         # 35 unmocked real PostgreSQL 18 suites
│   ├── e2e/                        # 4 Playwright Python suites (desktop, mobile 375px, 5-lang, platform)
│   └── perf/                       # k6 load & contention script
├── docs/
│   ├── CURRENT_STATE_AUDIT.md      # Git-derived + live himss2-dev catalog provenance
│   ├── HOSPITALOS_3_0_PRODUCT_ROADMAP.md
│   ├── pitch/INVESTOR_PITCH_KIT.md # 1-page exec summary, 10-slide outline, 5-min demo script & FAQ
│   ├── clinical/                   # Hazard Register (CH-01..22), Workflow Matrix (0/16), Gated eMAR Spec (#53+)
│   ├── audit/01..19_*.md           # Full security, architecture, DPDP, WCAG & TASK 002.1 audit trail
│   ├── openapi.yaml / api.md       # OpenAPI 3.1 contract (199 non-catchall paths)
│   ├── screenshots/01..07*.png     # Frozen v0.1.0-rc.1 baseline UI captures
│   ├── walkthrough/                # 1m54s captioned MP4 + SRT
│   ├── finance/ · security/ · operations/ · performance/ · compliance/ · interview/
├── src/
│   ├── proxy.ts                    # CSP nonces, CSRF guard, X-Prototype-Mode, auth prefix redirects
│   ├── app/                        # 59 pages + 200 API route.ts files (271 handlers)
│   ├── components/                 # 55 React components (incl. PlatformAdmin & PlatformShowcase workspaces)
│   ├── services/                   # 41 domain services (zero NextRequest imports)
│   ├── lib/                        # 76 utilities (reality/, platform-security/, platform-showcase/, i18n/, crypto, locks)
│   └── validators/                 # 29 Zod 4.6.7 .strict() schema modules
├── KNOWN_LIMITATIONS.md · RELEASE_READINESS.md · DISCLAIMER.md · CLINICAL_SAFETY_NOTICE.md
├── PRIVACY_NOTICE.md · TERMS_OF_DEMO_USE.md · INTENDED_USE.md · THIRD_PARTY_SERVICES.md
└── SECURITY_POLICY.md · RESPONSIBLE_DISCLOSURE.md · audit-allowlist.json · LICENSE
```

---

## 16. Demo Access Guide, Release Blockers (`RB-01`–`10`) & Legal Boundaries

### Two Separate Sign-In URLs (Do Not Mix)

- **`/platform-admin` (and `/platform-admin/showcase`):** Strictly **`PLATFORM_OWNER` / `PLATFORM_SECURITY_APPROVER`** (`PlatformOwner` table / `hims_platform`). Signing into `/login` with an owner email always returns `Invalid email or password`.
- **`/login`:** Strictly **hospital staff** (`User` table / `hims_app`). Synthetic `@hims.demo` accounts (`admin@hims.demo`, `reception@hims.demo`, `dr.sharma@hims.demo`, `dr.iyer@hims.demo`) require `DEMO_ADMIN_PASSWORD`, `DEMO_RECEPTION_PASSWORD`, and `DEMO_DOCTOR_PASSWORD` during seed — **and** in `NODE_ENV=production` builds (including Vercel Preview), `isDemoLoginBlockedInProd()` ([src/lib/demo-policy.ts](src/lib/demo-policy.ts)) blocks `@hims.demo` logins unless `NEXT_PUBLIC_ENABLE_DEMO_LOGIN=true` is explicitly enabled.

### Open Release Blockers (`RB-01`–`RB-10` — All Must Clear Before Any Real-Patient Use)

| ID | Blocker | Status |
| :---: | :--- | :---: |
| `RB-01` | Practicing-clinician validation & sign-off for `CH-01`–`CH-17` (+ `CH-18`–`22` eMAR) | `PENDING_EXTERNAL` |
| `RB-02` | Independent signed VAPT / penetration test report & remediation | `PENDING_EXTERNAL` |
| `RB-03` | CDSCO MDSW (July 2026) intended-use classification review | `PENDING_COUNSEL` |
| `RB-04` | DPDP Rules 2025, MHCA 2017 & THOTA 1994 counsel review + MSA/DPA/EULA | `PENDING_COUNSEL` |
| `RB-05` | Replace placeholder mailbox **`configure-before-public-launch@example.invalid`** | **`BLOCKED`** |
| `RB-06` | Buyer-funded India `ap-south-1` PG 18, snapshot DR drill & 180-day WORM/SIEM | `PENDING_EXTERNAL` |
| `RB-07` | TRAI-DLT SMS, Meta WhatsApp, email, payments, GSTIN/HSN, TURN/SFU video, PM-JAY & ABDM certs | `PENDING_EXTERNAL` |
| `RB-08` | Final product name trademark clearance (remove legacy internal `himss` identifiers) | `PENDING_COUNSEL` |
| `RB-09` | Windows Authenticode & Apple notarization signing | `PENDING_EXTERNAL` |
| `RB-10` | Production migration transition (`#17`–`#52` + `hims_platform`), SOP training & IR playbook | `PENDING_ENGINEERING` |

---

## 17. Contributing, License & Author

- **Contributing:** Keep route handlers thin (`auth -> feature gate -> Zod -> service`), use `withTenantTransaction` + integer-paise math, never commit credentials or non-synthetic PHI, never touch `release/production` or Neon `production`, and pass `typecheck`, `lint`, `test`, and `verify:invariants`.
- **License:** [MIT License](LICENSE) — Copyright (c) 2026 **Harsh Kumar Gupta** (`HarshkumarG007`).
- **Author:** **Harsh Kumar Gupta** (*Varanasi, India*) — Full-Stack & AI/ML Systems Engineer · Clinical Pharmacy (`D.Pharm`, BTEUP), `B.Sc. (PCM)`, `MCA`.
  - [HARSH-LAB Portfolio](https://harsh-lab-one.vercel.app/) · [LinkedIn](https://www.linkedin.com/in/harshkumarg/) · [GitHub](https://github.com/HarshkumarG007) · [Credly (Google)](https://www.credly.com/users/harshkumarg) · [Credly (IBM)](https://www.credly.com/users/harsh-kumar-gupta.03963a54/badges/credly)
  - Related Projects: [AurumAI](https://github.com/HarshkumarG007/AurumAI) · [Aegis](https://github.com/HarshkumarG007/Aegis) · [PRERNA](https://github.com/HarshkumarG007/PRERNA) · [ArthaIQ](https://github.com/HarshkumarG007/ArthaIQ) · [COGNIGUARD](https://github.com/HarshkumarG007/COGNIGUARD) · [DocuParseAi](https://github.com/HarshkumarG007/DocuParseAi)
