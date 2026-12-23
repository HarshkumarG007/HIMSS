# HIMSS 2.0 — Master Engineering Blueprint

| Field | Value |
| :--- | :--- |
| **Project** | Hospital Information & Management System 2.0 |
| **Repository** | `https://github.com/HarshkumarG007/HIMSS` |
| **Architecture** | Multi-tenant, multi-hospital modular monolith |
| **Primary Enhancement** | Intelligent OPD, Appointment, Token Generation and Queue Management |
| **Queue Policy** | Unified hybrid priority queue with configurable channel allocation and anti-starvation fairness |
| **Clinical Safety Scope** | OPD safety foundation (`PatientAllergy`, `PatientVital`, `ConsultationAmendment`, non-destructive `Patient` merge) — no AI diagnosis or automated dosing |
| **Implementation Strategy** | Full-system incremental integration preserving all existing working HIMSS modules |
| **Document Type** | Product Requirements + System Architecture + Agentic Engineering Execution Plan |
| **Version** | `1.1` (reconciled against repository state `06af0d8`) |
| **Active Branch** | `feat/himss-2-clinical-foundation` (branched off immutable `main` / `v0.1.0-rc.1` at `06c03ca`) |
| **Isolated Dev Database** | Neon branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, PostgreSQL 18) — **synthetic data only** |
| **Status** | **Phase 17 (Slices A–E) + Phase 17.1 + Phase 17.2 Readiness Audit dev-verified on `himss2-dev`** (`ADR-030`/`ADR-031`; `23` migrations, `35` `ENABLE+FORCE RLS` tables, `78` `CHECK` constraints, `101`-handler authz matrix, `34` Vitest / `172`, `27/27` real-PG across 6 suites, strict contiguous `180` `AuditLog` hashes & `11` export checkpoints; report [15_PHASE_17_2_INDEPENDENT_READINESS_AUDIT.md](../audit/15_PHASE_17_2_INDEPENDENT_READINESS_AUDIT.md); unpushed, NOT production-ready) |

> **Shared Source of Truth:** This file governs HIMSS 2.0 work across human developers, AI coding agents, database/backend/frontend engineers, QA/security reviewers, and operations.
>
> **Evaluation & Clinical Boundary:** All development and tests run strictly against synthetic `@hims.demo` data. Passing automated tests does not constitute legal, clinical, or regulatory certification (`DPDP Act 2023`, `CERT-In`, `ABDM`, `HIPAA`). Every clinical hazard stays `UNVALIDATED` until signed off by a practicing clinician.

---

## Repository Reconciliation Snapshot (`06af0d8` — Read Before Coding)

This section maps the blueprint onto the **actual verified repository** so neither human developers nor AI coding agents duplicate work, overwrite existing ADRs, or violate live database invariants.

### Verified Baseline Already Implemented
| Blueprint Area | Actual Status in Repo (`feat/himss-2-clinical-foundation` @ `06af0d8`) | Authoritative Existing Reference |
| :--- | :--- | :--- |
| **Existing Modules (Patients, Appointments, Consultations, Wards/Beds/Admissions, Billing/Payments/Refunds, Discharges, Reports, Users, Audit)** | **Live & Verified** (`31` API route files / `47` HTTP handlers, Next.js `16.5.1`, TypeScript, Prisma `7.10.1`, PostgreSQL `18`, Tailwind CSS `4`, Zod `4`, Vitest `5`, Playwright Chromium E2E) | [architecture.md](../architecture.md), [database.md](../database.md), [api.md](../api.md) |
| **Phase 0 — Repository Audit** | **Complete** (`14` security, forensic, ASVS, STRIDE, DPDP, WCAG, and Gate 4 reports) | [VERIFICATION.md](../VERIFICATION.md), `docs/audit/` |
| **Phase 1 — Multi-Tenant & RLS Foundation** | **Complete & Verified on `himss2-dev`** (`20261220000000_multi_tenant_rls_foundation`): `Organization`, `Facility`, `Department`, `FacilityMembership`; `ENABLE` + `FORCE ROW LEVEL SECURITY` on `19` tables; `withTenantTransaction` / `withTenantRead`; `4` narrow `SECURITY DEFINER` RPCs; `Doctor[facilityId, userId]`, `Patient[organizationId, uhid]`, `Bill[facilityId, billNumber]`, `Ward[facilityId, name]`; `rollback-multi-tenant-rls.sql` drilled cleanly | [PHASE17_ARCHITECTURE.md](../phase17/PHASE17_ARCHITECTURE.md), [decisions.md](../decisions.md) (`ADR-029`) |
| **Security & Integrity Baseline** | Least-privilege DB roles (`hims_app`, `hims_audit_reader`, both `rolbypassrls = false`), append-only SHA-256 hash-chained `AuditLog` + `AuditExport` reconciliation, integer-paise money math + idempotent payments/refunds, `FOR UPDATE NOWAIT`, per-request strict CSP nonces (`ADR-028`), streamed `readJsonBody` byte caps, atomic `LoginAttempt` throttling, `38` suites / `208` automated tests (`29` Vitest / `149` + `9` real PG / `59`) + Playwright E2E under `hims_app` (`-pooler`) | [DATABASE_PRIVILEGE_SEPARATION.md](../security/DATABASE_PRIVILEGE_SEPARATION.md), [PAYMENT_IDEMPOTENCY.md](../finance/PAYMENT_IDEMPOTENCY.md), [AUDIT_EXPORT_VERIFICATION.md](../security/AUDIT_EXPORT_VERIFICATION.md) |
| **Clinical & Operational Governance** | Three executable docs published (`UNVALIDATED` pending clinician review) | [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md), [INDIA_REGULATORY_MATRIX.md](../compliance/INDIA_REGULATORY_MATRIX.md), [DOWNTIME_PROCEDURE.md](../infrastructure/DOWNTIME_PROCEDURE.md) |

### Six Concrete Repository Constraints & Refinements
1. **Replace the 1:1 Per-Minute Appointment Index:** Current PostgreSQL enforces `uniq_doctor_active_appointment_slot` (`1` active appointment per `(doctorId, scheduledAt)`). Multi-patient slots (`09:00–09:30`, capacity `15`) must move uniqueness to `SlotInstance` + active `(patientId, slotId)` uniqueness when Slice A/B lands.
2. **Guest Bookings vs `Appointment.createdById` & Free-Text `department`:** Make `Appointment.createdById` nullable with a SQL `CHECK` (`staff` channels require `createdById IS NOT NULL`; `KIOSK` requires `kioskDeviceId IS NOT NULL`; `REMOTE_GUEST` requires `guestRefHash IS NOT NULL`). Bind `Doctor`, `Appointment`, `SlotInstance`, and `QueueSession` to `Department.id` (`ON DELETE RESTRICT`) rather than relying only on free-text `department`.
3. **Real-Time Transport on Vercel Serverless + Neon:** Long-lived SSE/WebSockets do not share in-memory pub/sub across serverless instances and risk exhausting Neon pool connections. Ship **monotonic `QueueSession.version` + `ETag` / `304 Not Modified` smart polling** (`3–5s` active, paused when hidden, short CDN `s-maxage=2` for public TV boards) first; graduate to Redis / Ably / Neon Realtime fan-out via transactional `OutboxEvent` only when measured scale warrants it.
4. **Anti-Starvation Hybrid Priority (Not Static FIFO/Walk-In):** Enforce channel reservation quotas + `releaseUnusedAt` at admission, and bounded fairness inside the active `WAITING` queue (`maxConsecutiveOnsite` / wait-age boost) so continuous walk-ins never starve already checked-in follow-up or remote patients.
5. **Kiosk Security, Zero-PII Guest Flows & OTP Reality:** Wall-mounted kiosks authenticate via a revocable device-scoped **`KioskDevice`** token (hashed in DB, zero staff cookie, inactivity reset). Mobile lookup in unauthenticated flows must never return patient names or history. QR codes carry opaque hashed `accessCode`s (zero PII/IDs), rendered as local inline SVG with `@media print` `80mm`/`58mm` thermal receipt CSS. Without a paid TRAI-DLT SMS provider, implement a pluggable `VerificationProvider` interface (clearly labeled demo stub + rate limits + active-booking caps per phone).
6. **Neon Owner `BYPASSRLS` & Honest Offline Fallback:** Neon's `neondb_owner` holds `rolbypassrls = true`, so `ENABLE` + `FORCE ROW LEVEL SECURITY` confines `hims_app` and `hims_audit_reader` — not owner connections. Runtime must always connect as `hims_app`. For offline kiosks, use idempotency keys for flaky Wi-Fi and fail honestly to the manual slip workflow in [DOWNTIME_PROCEDURE.md](../infrastructure/DOWNTIME_PROCEDURE.md) rather than issuing uncoordinated offline token numbers.

### Code Layout & ADR Numbering Note
- **Keep existing repository layout** (`src/app/`, `src/components/`, `src/services/`, `src/validators/`, `src/lib/`, `prisma/`) — do **not** perform a speculative rewrite into `src/modules/`.
- **Do not renumber `ADR-001`–`ADR-029`** in [decisions.md](../decisions.md). New HIMSS 2.0 OPD/Queue decisions continue sequentially from **`ADR-030`+**. See [Section 63](#63-decisions-that-should-be-formally-recorded) for the crosswalk.

---

## 1. Executive Summary

HIMSS 2.0 evolves the existing Hospital Information & Management System into a configurable, multi-hospital healthcare operations platform.

The primary objective is to improve day-to-day hospital operations through intelligent patient management, appointment scheduling, capacity planning, token generation, real-time queue management, clinical safety workflows, and operational analytics.

The platform must support:
- Multiple hospitals and branches with independent configurations.
- Multiple departments, rooms, equipment resources, and doctors.
- New patients and returning patients (with continuity of care).
- On-site wall-mounted kiosk registration (guest & returning).
- Reception-assisted registration.
- Remote guest registration and registered patient appointments.
- Follow-up consultations (`SCHEDULED_FOLLOWUP`, `UNSCHEDULED_FOLLOWUP`, `NEW_COMPLAINT`).
- Admin-configurable daily, department, doctor, and time-slot capacity with channel quotas.
- Unified hybrid priority queue management with anti-starvation fairness.
- Real-time patient waiting information (current token, patients ahead, slot, day + date, ETA range).
- Doctor consultation and reception command-center dashboards.
- Public waiting-room displays (strictly zero-PHI).
- Patient 360 history, encounter continuity, and OPD clinical safety (`PatientAllergy`, `PatientVital`, `ConsultationAmendment`, non-destructive `Patient` merge).
- Full preservation and integration of existing Billing, Payments/Refunds, IPD Admissions, Discharges, Reports, Users, and Audit modules.
- Auditable administrative and clinical operations.

Implementation prioritizes correctness, safety, reliability, usability, security, and maintainability over premature architectural complexity.

## 2. Confirmed Product Decisions

| Decision | Final Direction |
| :--- | :--- |
| **Deployment** | Multi-hospital and multi-branch (Cloud SaaS first; India `ap-south-1` residency required before real PHI) |
| **Tenant Architecture** | Shared PostgreSQL platform with strict tenant isolation (`Organization → Facility → Department` + `ENABLE`/`FORCE RLS`) |
| **Queue Model** | Unified hybrid priority queue with separate admission channels |
| **On-Site Registration** | Protected configurable capacity + preferred normal admission channel (never overrides clinical urgency) |
| **Follow-Up Patients** | Dedicated visit classification, reserved allocation, and linked encounter continuity |
| **Remote Registration** | Appointment-first; physical queue admission only after `CHECKED_IN` |
| **Guest Mode** | First-class workflow both on-site (kiosk) and remotely (public portal) |
| **Kiosk** | Device-scoped first-class registration channel with print receipt + local SVG QR |
| **Capacity** | Admin-controlled by hospital, facility, department, doctor, date, time slot, and resource availability |
| **Clinical Safety** | Phase 17 Step 4 OPD safety models integrated; no AI diagnosis or automated dosing |
| **Existing Modules** | Preserve and integrate (never rewrite working modules blindly) |
| **Architecture** | Modular monolith initially |
| **Database** | PostgreSQL 18 / Neon + Prisma 7 (`hims_app` runtime, `hims_audit_reader` audit export, `neondb_owner` migrations only) |
| **Real-Time Updates** | `QueueSession.version` + `ETag` polling initially on Vercel; SSE/WebSockets via transactional outbox when infra/scale justifies |
| **Deployment Strategy** | Staged rollout: `himss2-dev` → staging hospital → single-department pilot → multi-department → multi-hospital |

---

# PART I — PRODUCT REQUIREMENTS

## 3. Product Vision

Build one coordinated hospital operations platform that makes the patient journey predictable and safe from registration to consultation, admission, treatment, billing, and discharge.

The platform aims to reduce:
1. Unnecessary physical waiting and missed turns.
2. Overcrowded registration counters.
3. Duplicate patient records.
4. Appointment overbooking and doctor overload.
5. Poor workload distribution across doctors/departments.
6. Unused/wasted appointment capacity when channels under-book.
7. Unpredictable consultation delays without ETA visibility.
8. Fragmented follow-up management requiring patients to repeat history.
9. Manual administrative intervention during doctor absence/delays.
10. Lack of real-time operational visibility.

## 4. Primary Users and Responsibilities

### 4.1 Platform Administrator
- **Responsibilities:** Create and manage hospital organizations; configure platform-level settings; manage tenant lifecycle; manage platform permissions; monitor operational health; configure service plans if applicable.
- **Restrictions:** Platform administration must **not** automatically grant unrestricted access to clinical records.

### 4.2 Hospital / Facility Administrator
- **Responsibilities:** Configure facilities and rooms; create departments; manage doctors, staff, and `KioskDevice` registrations; configure recurring schedules, date exceptions, and holidays; configure daily/slot capacities and channel quotas; configure priority/fairness policies; manage resources; view operational analytics; manage notifications.

### 4.3 Receptionist
- **Responsibilities:** Register new patients; search existing patients; generate walk-in and follow-up appointments; assist elderly/non-smartphone guests; check patients in (manual or QR scan); manage cancellations/rescheduling within permissions; monitor waiting queues and handle doctor pause/reassign workflows.

### 4.4 Doctor
- **Responsibilities:** View assigned patients only (`DOCTOR` isolation enforced in SQL projections); review previous encounters, allergies, vitals, and diagnoses; call/recall patients; mark no-shows; hold/pause queue; record immutable signed consultations and amendments; request investigations; complete encounters; prescribe follow-up dates; trigger authorized `EMERGENCY` escalation with mandatory reason.

### 4.5 Patient
- **Responsibilities:** Register (or use guest flow); book remote appointments; view own appointment history; check in on arrival; monitor live token status and ETA range; receive notifications; access authorized personal records.

### 4.6 Kiosk User
- Requires **no account or password**.
- Restricted, large-touch, multilingual registration interface powered by a revocable device-scoped token.
- Must **never** expose hospital administration, staff cookies, or another patient's medical record.

---

# PART II — SYSTEM ARCHITECTURE

## 5. Architectural Principles

1. **Multi-tenancy from day one** — present in every tenant-owned table with `ENABLE`/`FORCE RLS` (no implicit defaults).
2. **Server-side authority** — all business rules, quota checks, and state transitions run on the server, never solely in frontend components.
3. **PostgreSQL as source of truth** — appointments, capacity counters, token sequences, and queue states live transactionally in Postgres (never solely in Redis or browser memory).
4. **Transactional token allocation** — atomic locking, unique constraints, and idempotency keys guarantee zero duplicates and zero oversells.
5. **Identity separation** — permanent `Patient` ID ≠ `Appointment` ID ≠ `QueueToken` ID/number.
6. **Lifecycle separation** — coarse reservation status (`Appointment.status`) ≠ live physical queue status (`QueueToken.status`).
7. **Clinical urgency separation** — authorized clinical urgency overrides administrative channel preference; algorithms never autonomously diagnose or assign emergency status.
8. **Auditability** — every sensitive mutation, override, priority escalation, merge, and state transition creates an immutable audit/event record.
9. **Preserve working code** — never remove existing working modules without a verified replacement.
10. **Human gatekeeping** — AI agents must never independently deploy unapproved clinical or production changes.

## 6. Proposed System Architecture

```text
                       HIMSS 2.0 PLATFORM
                               |
                    Platform Administration
                               |
                Multi-Tenant Organization Layer
                  (ENABLE / FORCE RLS in PG 18)
                               |
          +--------------------+--------------------+
          |                    |                    |
      Hospital A           Hospital B           Hospital C
          |                    |                    |
      Facilities           Facilities           Facilities
          |                    |                    |
      Departments          Departments          Departments
          |                    |                    |
    Doctors / Rooms      Doctors / Rooms      Doctors / Rooms
          |                    |                    |
          +--------------------+--------------------+
                               |
              NEXT.JS 16 MODULAR MONOLITH (src/)
                               |
       +-----------------------+-----------------------+
       |                       |                       |
 Patient Engine        Scheduling Engine        Queue Engine
 - Patient 360         - ScheduleTemplate       - QueueSession
 - Duplicate Check     - ScheduleException      - QueueToken
 - Safe Merge          - SlotInstance           - PriorityPolicy
 - Allergies/Vitals    - Resource Capacity      - Fairness / ETA
       |                       |                       |
       +-----------------------+-----------------------+
                               |
                      INTEGRATION LAYER
       +-----------------------+-----------------------+
       |                       |                       |
 Billing / Refunds     IPD / Consultations      Notifications
 Payments (paise)      Admissions / Discharge   Analytics / Audit
                       Amendments / Rx          Hash-Chained Export
                               |
                PostgreSQL 18 / Neon (RLS)
      hims_app (runtime) | hims_audit_reader | owner (DDL)
                               |
           [Transactional Outbox / Polling ETag]
                               |
    [Phase B: Durable Workers + SSE/Redis Fan-Out if needed]
                               |
       +-----------------------+-----------------------+
       |                       |                       |
 Kiosk (/kiosk)         Guest Portal (/book)    Doctor Dashboard
 Display (/display)     Live Queue (/queue)     Reception / Admin
```

## 7. Technology Stack (Aligned with Existing Repository)

| Layer | Technology in Repo / Target | Notes |
| :--- | :--- | :--- |
| **Frontend** | Next.js `16.5.1` (App Router) + React `19` | Keep existing `src/app/` structure |
| **Language** | TypeScript `5.8` (strict) | `npm run typecheck` gate |
| **Styling** | Tailwind CSS `4` | Accessible responsive layouts (`375/768/1280px`), zero inline `style={{}}` under strict CSP |
| **Backend** | Next.js Route Handlers + `src/services/` | Modular monolith; `readJsonBody` byte caps |
| **Database** | PostgreSQL `18` (Neon) | Direct host for migrations/PG tests, `-pooler` for runtime |
| **ORM** | Prisma `7.10.1` (`@prisma/adapter-pg`) | Zero schema drift verified via `migrate diff --exit-code` |
| **Validation** | Zod `4.6.7` (`.strict()`) | Shared request/pagination/policy schemas |
| **Auth** | Signed HttpOnly JWT (`__Host-` on HTTPS) + `sessionVersion` + `FacilityMembership` | Plus revocable `KioskDevice` scoped token for kiosk routes |
| **Authorization** | Centralized `ROLE_PERMISSIONS` + service-layer `assertPermission` + PostgreSQL RLS | Defense in depth at route, service, SQL projection, and DB layers |
| **Real-Time** | **v2.0 Phase A:** `QueueSession.version` + `ETag`/`304` smart polling (`s-maxage=2` on public TV) | **Phase B:** Transactional `OutboxEvent` → SSE / Redis / Ably when scale justifies |
| **Background Jobs** | Durable DB job/outbox table (Phase B) | Idempotent retries for notifications & waitlist expiry |
| **Cache** | CDN `s-maxage` initially; Redis only when measured load justifies | Avoid premature infrastructure |
| **Testing** | Vitest `5` (unit/integration + real-PG suites) + Playwright Chromium E2E + k6 | Automated `typecheck`, `lint`, `audit:deps`, `verify:pg-objects`, `verify:privileges`, `verify:invariants` |
| **API Docs** | `docs/openapi.yaml` + `docs/api.md` + `docs/postman_collection.json` | Keep parity with route handlers |
| **CI/CD** | GitHub Actions (`.github/workflows/ci.yml`) + Vercel | Owner migrations never run inside `vercel-build` |

**Why a Modular Monolith?** Easier transactional consistency across scheduling, tokens, queues, clinical encounters, and billing; simpler debugging; zero distributed-transaction overhead; clean domain boundaries under `src/services/` allow extraction later if scale genuinely demands it.

---

# PART III — MULTI-TENANT ARCHITECTURE

## 8. Organization Hierarchy

```text
Platform
  +-- Organization (already implemented: model Organization)
        +-- Facility / Hospital (already implemented: model Facility)
              +-- Department (already implemented: model Department)
                    +-- Service (upcoming)
                    +-- Doctor / Practitioner (already implemented; link departmentId FK)
                    +-- Room (upcoming)
                    +-- Equipment / Resource (upcoming)
```

- One `Organization` may operate multiple `Facility` branches.
- One `User` / `Doctor` may hold active `FacilityMembership` and `Doctor` profiles across multiple facilities (`@@unique([facilityId, userId])`, already implemented).

## 9. Tenant Isolation

- **Already enforced (`06af0d8`):**
  - `organizationId` and `facilityId` (`NOT NULL`, no DB default) on all tenant-owned tables (`AuditLog` allows `NULL` strictly for anonymous `LOGIN_FAILED` / `LOGIN_FAILED_DISABLED` via `AuditLog_tenant_or_anon_login` `CHECK`).
  - `ENABLE` + `FORCE ROW LEVEL SECURITY` on `19` tables using `NULLIF(current_setting('app.current_org_id', true), '')::text` and `app.current_facility_id` (`set_config(..., true)` inside `withTenantTransaction` / `withTenantRead` for PgBouncer transaction-pool safety).
  - Tenant context derived strictly from verified JWT + `public.load_session_user_context(...)` — **never** from browser-supplied IDs.
  - Cross-tenant isolation proven by [tenant-rls.pg.test.ts](../../tests/pg/tenant-rls.pg.test.ts) (`8/8` passing as real `hims_app` / `hims_audit_reader`).
- **Rule for every new HIMSS 2.0 table:** Must include `organizationId` + `facilityId` (`NOT NULL`, no default), composite leading indexes, `ENABLE` + `FORCE RLS`, explicit grants in [privilege-separation.sql](../../prisma/sql/privilege-separation.sql), entries in [verify-pg-objects.ts](../../scripts/verify-pg-objects.ts) & [verify-privileges.ts](../../scripts/verify-privileges.ts), and adversarial cross-tenant PG tests.
- **Known deferred boundary:** Neon's `neondb_owner` holds `rolbypassrls = true`, so owner connections bypass RLS; runtime must strictly connect as `hims_app`. Composite `(organizationId, facilityId, <fk>)` foreign keys are deferred defense-in-depth (currently enforced by in-tx RLS-scoped service lookups).

---

# PART IV — CORE DOMAIN MODULES

## 10. Patient 360 Management (Including Phase 17 Step 4 Safety Models)

**Goal:** Give every patient one permanent internal identity with longitudinal continuity across visits and departments — without duplicating records or leaking history.

### Profile Sections
- **Identity:** Permanent internal `Patient.id`, tenant-scoped `UHID` (`@@unique([organizationId, uhid])`), name (+ NFKC `canonicalName`), DOB/age, gender, verified external identifiers (e.g. ABHA later).
- **Contact & Emergency:** Phone (+ canonical Indian mobile normalization), email, address, emergency contact.
- **Clinical Safety (Step 4):** Structured `PatientAllergy` (append-only status transitions `ACTIVE → INACTIVE / RESOLVED / ENTERED_IN_ERROR`; deterministic keyword check returning `409 ALLERGY_CONFLICT_REQUIRES_ACK`), `PatientVital` (UCUM integer units + SQL `CHECK` physiological sanity bounds).
- **Longitudinal Care:** Previous `Consultation`s (+ `icd10Code`, `signedAt`, append-only `ConsultationAmendment` preserving original text untouched), `PrescriptionItem`s, investigations/lab links, `Appointment`s, `QueueToken`s, follow-up recommendations, IPD `Admission`s/`Discharge`s, and `Bill`s/`Payment`s/`Refund`s.

### Identity & Deduplication Rules
- Permanent `Patient.id` ≠ `Appointment.id` ≠ `QueueToken.id` ≠ `tokenLabel` (`GM-042`).
- Existing `canonicalName` + `canonicalPhone` advisory-lock guard flags probable duplicates (`DUPLICATE_PATIENT` / `confirmDuplicate` audited override).
- Authorized **non-destructive merge** (`mergedIntoPatientId`, `mergedAt`, `mergedByUserId`, `mergeReason`): lock both rows in canonical `ORDER BY id ASC FOR UPDATE` order, reject self-merge/cycles, block new bookings/admissions against merged sources (`409 PATIENT_MERGED`), record full audit trail. **Never auto-merge solely on name similarity or unverified phone numbers.**
- Guest bookings link to a verified permanent patient record upon staff/OTP verification.

## 11. Guest Registration (On-Site & Remote)

### On-Site Guest (Wall-Mounted Kiosk `/kiosk`)
1. Select language (`English` / `Hindi` / extensible i18n dictionary).
2. View static red-flag emergency banner (*"Chest pain, severe breathlessness, bleeding, or unconsciousness? Go straight to Emergency — do not wait for a token."*).
3. Select **New Patient** or **Existing Patient**.
4. Enter minimum required details (or scan existing patient QR card).
5. Complete verification step (`VerificationProvider` — demo stub clearly labeled until DLT SMS integration; zero PII leaked on mobile match!).
6. Select department, doctor (or "First Available"), and consultation type.
7. Server checks live slot capacity and allocates token transactionally.
8. Display booking reference + local inline SVG QR code + printable `80mm`/`58mm` thermal receipt (`@media print`).
9. Auto-reset screen after inactivity timeout (`30–60s`) so the next patient never sees prior input.

### Remote Guest (Public Portal `/book`)
1. Select hospital/facility, department, doctor (or service), date/day, and available slot.
2. Enter minimal contact info + anti-abuse protection (rate limit + honeypot/Turnstile readiness + active-booking cap per phone).
3. Verify contact via `VerificationProvider`.
4. Confirm booking atomically (`BOOKED` / `CONFIRMED`) — **does NOT enter the physical waiting queue**.
5. Receive opaque booking reference + QR code (hashed in DB, zero PII in QR) + live queue tracker link (`/queue/[code]`).
6. Check in physically on arrival (QR scan at kiosk/reception) within configurable arrival grace window; un-checked-in slots expire cleanly so walk-ins aren't blocked.

## 12. Doctor Management
- Name, professional registration number, specialization, department FK (`Department.id`), assigned facilities (`@@unique([facilityId, userId])`), consultation services, recurring working-hour templates, leave/date exceptions, default consultation duration estimate, assigned rooms, availability status, and consultation permissions.

## 13. Resource Management
- Track consultation rooms (`Room`), diagnostic rooms, medical equipment, and required support staff (`Resource` / `ResourceAllocation` as services expand).
- Effective capacity considers doctor, room, and mandatory equipment availability rather than assuming every service requires exactly one doctor and nothing else:
  `C_effective = min(C_doctor, C_room, C_resource)` (for multi-resource procedures, check the full allocation set).

---

# PART V — SCHEDULING AND CAPACITY ENGINE

## 14. Scheduling Hierarchy

```text
Organization
  -> Facility
    -> Department (FK)
      -> Service
        -> Doctor (and optional Room / Resource)
          -> Service Date (IST, day-of-week aware)
            -> Time Slot (SlotInstance)
              -> Channel Quota (on-site / follow-up / remote / shared)
                -> Visit Type (NEW / SCHEDULED_FOLLOWUP / UNSCHEDULED_FOLLOWUP / NEW_COMPLAINT)
```

## 15. Admin-Controlled Schedule & Capacity Configuration

Hospital administrators configure per facility, department, doctor, weekday/weekend, and date:
- Working days, operating hours, holidays, and special working days.
- Doctor leave, room closure, and slot block/pause (`ScheduleException`).
- Slot start/end times and expected consultation duration.
- Daily maximum capacity and per-slot maximum capacity.
- Channel quotas (`onsiteQuota`, `followupQuota`, `remoteQuota`) and shared overflow pool.
- Guest booking enable/disable toggle.
- Booking lead-time window, booking cutoff, check-in grace window, and `releaseUnusedAt` cutoff.
- Cancellation/rescheduling cutoff, overbooking (disabled by default), and waitlist eligibility.

### Illustrative Slot Configuration (All Editable, Zero Hardcoded Defaults)
| Time Slot | Total | On-Site | Follow-Up | Remote | Release Unused |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `09:00–09:30` | `15` | `8` | `4` | `3` | `10 min` before slot start |
| `09:30–10:00` | `15` | `8` | `4` | `3` | `10 min` before slot start |
| `10:00–10:30` | `15` | `8` | `4` | `3` | `10 min` before slot start |
| `10:30–11:00` | `15` | `8` | `4` | `3` | `10 min` before slot start |

### Capacity Rules & Schedule Versioning
- **Invariant:** `onsiteBooked + followupBooked + remoteBooked + sharedBooked <= effectiveCapacity`.
- **Dynamic release:** Unused reserved quotas roll into shared capacity once `NOW() >= releaseAt` — never invalidating already-confirmed appointments.
- **Schedule versioning:** Editing `ScheduleTemplate` increments `version` and affects only future/unbooked slots; existing confirmed appointments keep their reserved capacity unless explicitly rescheduled via controlled workflow.

---

# PART VI — TOKEN GENERATION ENGINE

## 16. Token Identity

Token identity is strictly scoped and separate from permanent patient identity:

```text
Facility:    fac_default (MAIN)
Department:  GM (General Medicine)
Doctor:      doc_sharma
Date (IST):  2026-12-21 (Monday)
Slot:        10:00–10:30 AM
Token Label: GM-042         (human-readable; UNIQUE per queueSessionId)
Token ID:    cuid()         (immutable internal PK)
Access Code: random 128-bit (SHA-256 hashed in DB; encoded in QR — zero PII)
```

## 17. Token-Generation Workflow

1. Validate authenticated actor (`RECEPTION`/`DOCTOR`/`ADMIN`), `KioskDevice` token, or public guest rate-limit/captcha context.
2. Check idempotency key (`(queueSessionId, idempotencyKey)`) — replay existing confirmed response if matched.
3. Resolve or create permanent/temporary `Patient` record (reusing canonical advisory-lock duplicate check).
4. Validate `Organization`, `Facility`, `Department`, `Doctor`, and `Room` inside `withTenantTransaction`.
5. Lock `SlotInstance` (`FOR UPDATE`), then `QueueSession` (`FOR UPDATE`) — canonical lock order!
6. Validate schedule open status, booking/arrival cutoffs, and patient eligibility (reject `MERGED` source patients with `409 PATIENT_MERGED`).
7. Verify `bookedTotal < effectiveCapacity` AND (`channelBooked < channelQuota` OR (`NOW() >= releaseAt` AND `bookedTotal < effectiveCapacity`)).
8. Increment `SlotInstance` counter and `QueueSession.lastTokenSeq` + `QueueSession.version` atomically.
9. Create `Appointment` (reservation) and, if admission policy permits (immediate walk-in/check-in), create `QueueToken` (`WAITING`) — remote bookings receive `Appointment` + `ISSUED` reference until physical check-in.
10. Write append-only `QueueEvent` and `AuditLog` entry.
11. Write `OutboxEvent` (when Phase B workers enabled).
12. Commit transaction and return confirmation + opaque QR `accessCode`.

## 18. Concurrency Safety

- **Canonical lock order:** `SlotInstance` `FOR UPDATE` → `QueueSession` `FOR UPDATE` → `Appointment` → `QueueToken`. Separate rows per doctor-slot/session prevent unrelated doctors from blocking each other.
- **No `COUNT(*) + 1`:** Sequence comes strictly from `UPDATE "QueueSession" SET "lastTokenSeq" = "lastTokenSeq" + 1, "version" = "version" + 1 WHERE "id" = $1 RETURNING "lastTokenSeq"`.
- **Unique constraints:** `UNIQUE(facilityId, doctorId, serviceDateIst)` on `QueueSession`; `UNIQUE(queueSessionId, tokenSeq)` and `UNIQUE(queueSessionId, idempotencyKey)` on `QueueToken`; active `(patientId, slotId)` uniqueness on `Appointment`.
- **Cancellation / No-Show release:** Decrement slot counter strictly via compare-and-set transition (`status != 'CANCELLED'` → `'CANCELLED'`), guaranteeing capacity is released **exactly once**.
- **No Redis-only locks:** PostgreSQL enforces correctness even during cache/worker restarts.

---

# PART VII — INTELLIGENT QUEUE MANAGEMENT

## 19. Unified Queue Architecture

One coordinated queue per `(facilityId, doctorId, serviceDateIst)` (with optional separate virtual lane for teleconsultation if later added):
- **Registration Channels (`channel`):** `KIOSK`, `RECEPTION`, `FOLLOW_UP`, `REMOTE_GUEST`, `REMOTE_PORTAL`.
- **Visit Categories (`visitType`):** `NEW`, `SCHEDULED_FOLLOWUP`, `UNSCHEDULED_FOLLOWUP`, `NEW_COMPLAINT`.
- **Clinical Urgency (`priorityClass`):** `EMERGENCY` (staff-authorized override only), `ONSITE`, `FOLLOWUP`, `REMOTE`.

## 20. Hybrid Priority & Anti-Starvation Policy

Admin-configurable `PriorityPolicy` per facility and department:
1. **`EMERGENCY` (Clinical Override):** Authorized clinical staff (`DOCTOR`/`ADMIN`/future triage nurse) escalates a patient with mandatory `reason >= 10 chars`, audited immutably. Served first.
2. **Channel & Visit-Type Preference:** Default admission/service preference favors `KIOSK`/`ONSITE`, then `FOLLOW_UP`, then checked-in `REMOTE`.
3. **Bounded Fairness / Anti-Starvation:** Enable configurable **`maxConsecutiveOnsite`** (default e.g. `2`–`3`) and/or wait-age boost (`waitMinutes` past slot end) so continuously arriving walk-ins **cannot indefinitely delay** already checked-in follow-up or remote patients.
4. **Deterministic Tie-Breaking:** `(joinedQueueAt ASC, tokenSeq ASC)`.
5. **Physical vs Virtual Separation:** Remote bookings that have not completed `CHECKED_IN` never occupy active waiting positions.
6. **No-Show Expiry:** Patients missing configurable recalls move to `NO_SHOW` (with controlled re-entry policy) rather than blocking the queue indefinitely.

## 21. Separate State Machines (Reservation vs Queue)

### Coarse Reservation (`Appointment.status` — Backward-Compatible with `v0.1`)
`BOOKED → CONFIRMED → CHECKED_IN → COMPLETED` (terminal: `CANCELLED`, optional `NO_SHOW` / `RESCHEDULED` / `EXPIRED`).

### Live Queue Token (`QueueToken.status` — Rich Operational Lifecycle)
```text
ISSUED (remote reservation awaiting arrival)
  -> WAITING (physically checked in & eligible)
  -> CALLED
  -> IN_CONSULTATION
  -> COMPLETED
```
Additional controlled transitions: `RECALLED`, `ON_HOLD`, `DELAYED`, `NO_SHOW`, `CANCELLED`, `TRANSFERRED`.

Every transition executes server-side against an explicit transition table and appends an immutable `QueueEvent` (`fromStatus`, `toStatus`, `actorUserId` / `kioskDeviceId`, `reason`, `createdAt`).

## 22. Queue Position
**Never store `queuePosition` as a mutable source-of-truth column.** Derive it deterministically from active `WAITING` / `CALLED` entries under the facility's active `PriorityPolicy`.

## 23. Dynamic Estimated Waiting Time (ETA Range)
```text
ETA_center = sum(remaining_expected_consult_time for eligible patients ahead)
           + current_doctor_delay_adjustment
```
- Seeded from `slotDurationMinutes`, continuously updated using clamped rolling median/EMA of actual `completedAt - startedAt` durations plus active `QueueSession.delayMinutes`.
- Always display as an **approximate range** (e.g., `~25–35 min`, with `"Updated 4s ago"` timestamp) — never as a guaranteed appointment time.

---

# PART VIII — REAL-TIME APPLICATIONS

## 24. Patient Live Queue Dashboard (`/queue/[code]`)
Displays: token label (`GM-042`), department, doctor, day + date, assigned slot window, currently serving token, patients ahead, approximate ETA range, room/counter, consultation status, delay notices, missed-call/re-entry instructions, and notification toggle. Strictly scoped to that opaque `accessCode` + public aggregate token number (zero other patients' details).

## 25. Doctor Consultation & Queue Dashboard
Displays: current patient, next eligible patient, active waiting list with follow-up badges, allergy banners & vitals (Step 4), previous linked consultations/diagnoses/prescriptions, authorized clinical urgency flag, live consultation timer, and controls: **Call Next**, **Recall**, **Hold / Pause**, **Mark No-Show**, **Emergency Escalate** (reason required), **Transfer**, and **Complete Consultation**. Clinical needs always override estimated durations.

## 26. Reception Command Center
Displays: department-wise and doctor-wise queues, today's registrations (kiosk vs reception vs follow-up vs remote), checked-in vs waiting vs consulting counts, delayed appointments, no-shows, available vs occupied slots, doctor availability/pause controls, QR check-in scanner, and assisted registration launcher.

## 27. Admin Schedule, Capacity & Analytics Dashboard
Displays: live capacity editor (weekday/weekend, doctor, room, slot quotas, `releaseUnusedAt`, holidays), `KioskDevice` token manager (issue/revoke), `PriorityPolicy` simulator/editor, and KPIs: average & median waiting time, registration time, consultation duration, slot utilization, no-show rate, walk-in vs remote ratio, follow-up completion, queue abandonment, ETA accuracy, and doctor utilization.

## 28. Public Waiting-Room Display (`/display/[facilityCode]`)
Shows currently serving token, next upcoming tokens, department, room, doctor display name/code, status (`CALLED`/`WAITING`/`PAUSED`), slot window, and ETA range. **Strictly zero PII/PHI** — never displays patient names, phone numbers, ages, or diagnoses.

## 29. Real-Time Transport Strategy
- **Phase A (Default on Vercel + Neon):** Monotonic `QueueSession.version` + `ETag` / `304 Not Modified` polling (`3–5s` active, backed off/paused when tab hidden, `AbortController`, CDN `s-maxage=2` on zero-PHI TV boards). Database remains 100% authoritative.
- **Phase B (When scale warrants):** Transactional `OutboxEvent` + durable worker pushing ordered, idempotent events to SSE / WebSocket / Redis / Neon Realtime gateway. Clients always reconcile via authoritative snapshot fetch on reconnect.

---

# PART IX — KIOSK AND HARDWARE INTEGRATION

## 30. Kiosk Interface (`/kiosk`)
Large touch targets (`>= 48px`), senior-friendly typography, English/Hindi multilingual toggle, emergency red-flag warning, new/existing patient paths, minimal fields, opaque SVG QR + printable receipt, idle session timeout clearing screen state, and instant fallback instructions pointing to Reception.

## 31. Hardware Adapter Boundary
Isolate printers (`@media print` `80mm`/`58mm` thermal CSS first; optional ESC/POS WebUSB adapter later), QR/barcode scanners (HID keyboard-wedge input + camera fallback), and touch displays behind narrow TypeScript interfaces.

| Failure | Required Recovery |
| :--- | :--- |
| Printer disconnected / out of paper | Show clear message, keep valid token reference on screen/SMS, offer Reception reprint |
| QR scanner failure | Manual booking-reference entry fallback |
| Flaky Wi-Fi / double-tap | Idempotency-key replay returns exact same token (zero duplicates) |
| Extended network outage | Pause self-service minting cleanly; direct patients to Reception manual slip ([DOWNTIME_PROCEDURE.md](../infrastructure/DOWNTIME_PROCEDURE.md)) |
| Patient abandons kiosk | Auto-timeout wipes form state and returns to language welcome screen |
| Browser tab closes mid-flow | Recover receipt cleanly at Reception via verified lookup / reference |

---

# PART X — PATIENT COMMUNICATION

## 32. Notification Architecture
- Channels: Email, SMS (pluggable `VerificationProvider` / `NotificationProvider` — TRAI DLT templates required in India), browser notifications, optional WhatsApp, and printed receipt.
- Events: `appointment.booked`, `appointment.cancelled`, `appointment.rescheduled`, `checkin.reminder`, `token.approaching`, `token.called`, `queue.delayed`, `doctor.unavailable`, `followup.reminder`.
- Delivery runs asynchronously via durable outbox/jobs with idempotency keys. **A failed notification must never roll back a committed booking or token.**

---

# PART XI — DATABASE ENGINEERING

## 33. Target Entities Mapped to Existing Schema (`06af0d8`)

| Domain | Already Exists (`06af0d8`) | New for HIMSS 2.0 (Additive Migrations + `FORCE RLS`) |
| :--- | :--- | :--- |
| **Tenant & Access** | `Organization`, `Facility`, `Department`, `FacilityMembership`, `User` | `KioskDevice`, `PriorityPolicy` (`SystemConfiguration`) |
| **Patient & Clinical Safety** | `Patient`, `Consultation`, `PrescriptionItem` | `PatientAllergy`, `PatientVital`, `ConsultationAmendment`, `PatientIdentifier`, `PatientConsent`, `Patient` merge columns (`mergedIntoPatientId`, `mergedAt`, `mergedByUserId`, `mergeReason`), `Investigation` / `Referral` (later) |
| **Doctors, Rooms & Scheduling** | `Doctor` (add `departmentId` FK) | `Room`, `Resource`, `ScheduleTemplate`, `ScheduleException`, `SlotInstance`, `ResourceAllocation` (later) |
| **Appointments, Tokens & Queue** | `Appointment` (nullable `createdById` + `slotId`, `channel`, `visitType`, `guestRefHash`, `kioskDeviceId`, `departmentId`) | `QueueSession`, `QueueToken`, `QueueEvent` (append-only), `WaitlistEntry`, `WaitlistOffer` |
| **Events, Jobs & Notifications** | `AuditLog`, `AuditChainState`, `AuditExport`, `LoginAttempt` | `OutboxEvent`, `Notification`, `NotificationDelivery` (Phase B) |
| **Existing Core (Preserved)** | `Ward`, `Bed`, `Admission`, `Bill`, `BillItem`, `Payment`, `Discharge` | Linked seamlessly via `appointmentId` / `patientId` / `organizationId` / `facilityId` |

### Database Migration Rules
1. Inspect live `prisma/schema.prisma` and migrations before editing.
2. Back up target DB / use isolated Neon branch (`himss2-dev` first; frozen PITR branch before production).
3. Document identifier changes (respect PostgreSQL's 63-byte `NAMEDATALEN - 1` limit using explicit `map:`).
4. Write additive, backward-compatible migrations with zero implicit defaults on tenant columns.
5. Include `ENABLE` + `FORCE ROW LEVEL SECURITY` + closed-world grants in `privilege-separation.sql`.
6. Maintain and **empirically drill** rollback SQL where safe (refuse rollback if `>1` tenant exists).
7. Assert `prisma migrate diff --exit-code` (`No difference detected.`), `verify:pg-objects`, `verify:privileges`, and `verify:invariants`.
8. Never run destructive DDL against production without explicit owner sign-off and recovery plan.

---

# PART XII — SECURITY AND COMPLIANCE

## 34. Security Requirements
- Tenant-aware RBAC + SQL-level role projections + `ENABLE`/`FORCE RLS` (`hims_app`, `hims_audit_reader`, `rolbypassrls = false`).
- Revocable `KioskDevice` tokens (`tokenHash` only); zero shared staff cookies on public devices.
- Strict CSP nonces (`ADR-028`), `readJsonBody` byte caps, `no-store` on private APIs, origin/CSRF guards, rate limiting on public guest & booking routes, active-booking cap per phone, non-guessable hashed QR `accessCode`s.
- Zero PII/PHI on `/display/[facilityCode]` or public queue channels.
- Complete append-only `QueueEvent` + hash-chained `AuditLog` coverage.
- Backup, PITR restore drills, and incident response ([DISASTER_RECOVERY.md](../operations/DISASTER_RECOVERY.md)).

## 35. Patient Data Governance (India Context)
- Purpose-limited access, consent records, access logging, retention rules, correction/amendment workflows (never silently overwriting signed notes), authorized exports, and controlled inter-facility sharing.
- Align future interoperability with **ABDM FHIR R4** profiles via a separate integration layer rather than distorting core relational tables; track **DPDP Act 2023 / Rules 2025** obligations in [INDIA_REGULATORY_MATRIX.md](../compliance/INDIA_REGULATORY_MATRIX.md).

---

# PART XIII — AGENTIC IMPLEMENTATION ARCHITECTURE

## 36. Why Supervised Agentic Engineering?
One agent rewriting schema, services, UI, and security simultaneously introduces conflicting migrations, broken RBAC, silent regressions, and fake "done" states. Use bounded domain agents coordinated by an orchestrator with explicit file ownership, automated verification gates, and human approval at critical boundaries.

## 37. Agent Hierarchy

```text
                  HUMAN PROJECT OWNER
                          |
               ENGINEERING ORCHESTRATOR
                          |
     +--------------------+--------------------+
     |                    |                    |
 Architect /          Repository           QA & Security
 Spec Steward          Auditor              Coordinator
     |                    |                    |
     +--------------------+--------------------+
                          |
          DOMAIN IMPLEMENTATION (bounded)
  +----------+----------+----------+----------+----------+
  |          |          |          |          |          |
Database  Scheduling  Backend   Frontend   Security   Docs /
 Agent    & Queue     Agent      Agent      Agent     DevOps
  |          |          |          |          |          |
  +----------+----------+----------+----------+----------+
                          |
       INDEPENDENT TESTS + HUMAN REVIEW + MERGE
```

## 38. Specialist Agent Roles & Outputs

| # | Agent Role | Core Ownership | Primary Output |
| :--- | :--- | :--- | :--- |
| 1 | **Engineering Orchestrator** | Backlog, dependencies, integration, acceptance gates (never self-approves prod deploys) | Task plans & verified summaries |
| 2 | **Repository Auditor** | Inspect real code/schema/tests before edits (done at `06af0d8`) | `VERIFICATION.md` / `docs/audit/` |
| 3 | **Solution Architect** | Module boundaries, API/event contracts, ADRs, tenant boundaries | `PHASE17_ARCHITECTURE.md`, `decisions.md` |
| 4 | **Database Agent** | Prisma schema, additive migrations, RLS policies, grants, rollback SQL, query plans | Migrations + `verify:pg-objects` |
| 5 | **Backend Agent** | Services, validators, API routes, idempotency, state machines, authorization | `src/services/`, `src/app/api/` |
| 6 | **Frontend Agent** | Accessible, responsive UI consuming approved API contracts | `src/app/`, `src/components/` |
| 7 | **Queue & Scheduling Specialist** | Slot quotas, `releaseAt`, hybrid priority, fairness/aging, ETA range, race tests | Concurrency & fairness matrix |
| 8 | **Security Agent** | Cross-tenant RLS probes, RBAC, kiosk/guest abuse limits, PII/PHI leakage checks | `tenant-rls.pg.test.ts`, security findings |
| 9 | **QA Agent** | Unit, integration, real-PG concurrency, Playwright E2E, regression verification | Passing CI/test evidence |
| 10 | **DevOps & Reliability Agent** | CI/CD, Neon branches, env separation, monitoring, backups, rollback drills | `.github/workflows/`, DR logs |
| 11 | **Documentation Agent** | Keep blueprint, ADRs, API docs, verification logs, and README honest & synced | Updated `docs/` |

---

# PART XIV — AGENTIC EXECUTION RULES

## 39. Non-Negotiable Rules for Every Coding Agent
1. Inspect existing code and schema before modifying anything.
2. Never assume a module is missing without verifying.
3. Never replace working code solely to match an abstract template.
4. Never invent DB columns or API contracts without agreement.
5. Keep edits scoped — avoid touching unrelated modules.
6. Never bypass auth, RBAC, `withTenantTransaction`, or RLS.
7. Never enforce critical business rules exclusively in frontend code.
8. Never hardcode hospital capacities or channel quotas.
9. Never allow AI or unapproved code to alter clinical priority policy.
10. Never log real patient PHI or commit secrets/credentials.
11. Never execute destructive production migrations without explicit approval.
12. Never claim tests passed unless actually executed with output inspected.
13. Never mark a feature complete when only UI mocks exist.
14. Always update verification docs and ADRs for material changes.

## 40. Standard Agent Task Contract

```text
TASK ID:
TASK NAME:
BUSINESS OBJECTIVE:
WHY IT IS REQUIRED:
EXISTING CODE TO INSPECT:
FILES ALLOWED TO CHANGE:
DEPENDENCIES:
IMPLEMENTATION REQUIREMENTS:
SECURITY & RLS REQUIREMENTS:
DATABASE IMPACT:
API IMPACT:
TEST REQUIREMENTS:
ACCEPTANCE CRITERIA:
OUT-OF-SCOPE ITEMS:
RISKS & ROLLBACK:
DELIVERABLES:
```

Every completion report must list: inspected files, created/modified files, design choices, DB changes, exact commands & test outputs, problems hit and fixed, remaining risks, and the next recommended task.

## 41. Branch & Coordination Workflow
- `main` (`v0.1.0-rc.1` @ `06c03ca`) is **immutable** until release review.
- Active HIMSS 2.0 integration happens on **`feat/himss-2-clinical-foundation`** (or short-lived child feature branches merged back via PR/review):
  - `feat/himss-2-slice-a-scheduling`
  - `feat/himss-2-slice-b-token-queue`
  - `feat/himss-2-slice-c-dashboards`
  - `feat/himss-2-slice-d-kiosk-guest`
  - `feat/himss-2-slice-e-clinical-safety-waitlist`
- One owner per migration timestamp; serialize shared schema edits.
- Agree on Zod/API contracts before parallel backend/frontend work.

---

# PART XV — IMPLEMENTATION ROADMAP (RECONCILED WITH `06af0d8`)

| Blueprint Phase | Vertical Slice | Current Status | Key Deliverable / Exit Gate |
| :--- | :--- | :--- | :--- |
| **Phase 0** — Repository Audit | Baseline v0.1 | **DONE** (`06c03ca`) | `14` audit reports, `VERIFICATION.md`, immutable tag `v0.1.0-rc.1` |
| **Phase 1** — Multi-Tenant Foundation | Phase 17 Step 2 | **DONE** (`06af0d8` on `himss2-dev`) | `4` tenant tables, `19` `ENABLE+FORCE RLS` tables, rollback drilled, `8/8` `tenant-rls.pg.test.ts`, `9/9` PG suites (`59/59`), `29/29` Vitest (`149/149`), Playwright E2E under `hims_app` `-pooler` |
| **Phase 3 & 4** — Facility Switcher + Admin Scheduling & Capacity | **Slice A** | **DONE** (`84857a8` on `himss2-dev`) | `DashboardAuthProvider` active-facility badge/switcher; `Room`, `PriorityPolicy`, `ScheduleTemplate`, `ScheduleException`, `SlotInstance`, `QueueSession`; `18` migrations, rollback drilled, Playwright E2E + `/scheduling` 5-tab UI green |
| **Phase 5 & 6** — Atomic Token Engine + Hybrid Priority Queue | **Slice B** | **DONE** (`d05b3f3` on `himss2-dev`) | `QueueToken`, append-only `QueueEvent`, `KioskDevice`, `VerificationProvider` demo stub; nullable `Appointment.createdById` + `CHECK`; `16`-way burst (`3` wins / `13` `409 SLOT_FULL`); anti-starvation fairness + dynamic ETA range; exact-once cancel/no-show release; `ETag`/`304` verified |
| **Phase 7** — Staff Command Center & Doctor Queue Dashboard | **Slice C** | **DONE** (`himss2-dev`) | `/queue` (`QueueCommandCenter`), `GET /api/queue/sessions`, Doctor `Call Next/Recall/Hold/No-Show/Escalate/Complete`, Reception assisted check-in + walk-in minting, Admin Kiosk device manager, `ETag`/`304` visibility-aware polling, 3-role Playwright verified |
| **Phase 8** — Kiosk, Remote Guest, Live Queue & TV Display | **Slice D** | **DONE** (`himss2-dev`) | `/kiosk`, `/book`, `/queue/[code]`, `/display/[facilityCode]`; `en`/`hi` i18n, dependency-free ISO 18004 SVG QR, thermal print CSS, `60s` idle clear, honeypot + rate limits + booking cap, safe matching (`409 STAFF_VERIFICATION_REQUIRED`), QR expiry/revocation (`20` migrations), populated E2E `304_hits={'display': 1, 'tracker': 2, 'queue': 1}` |
| **Phase 2 / Step 4 & Waitlist** — OPD Clinical Safety + Waitlist | **Slice E** *(Next)* | Planned | `PatientAllergy` (`409 ALLERGY_CONFLICT_REQUIRES_ACK`), `PatientVital`, `ConsultationAmendment`, non-destructive `Patient` merge, `WaitlistEntry` automatic slot-release offers |
| **Phase 9** — Existing Module Integration | Cross-Slice | Ongoing | Keep Billing/Refunds, IPD Admissions, Discharges, Reports, Audit Exports green (`208+` regression tests) |
| **Phase 10** — Analytics & Intelligence | Post-Slice E | Planned | Wait times, slot/doctor utilization, channel ratios, no-show & ETA accuracy reports (non-clinical recommendations only) |
| **Phase 11** — Production Readiness & Pilot | Release Gate | Planned | Security pentest, k6 peak burst, DR drill, India `ap-south-1` residency, clinician hazard sign-offs, single-department pilot (`General Medicine`) |

---

# PART XVI — RISK REGISTER AND FAILURE RECOVERY

## 54. Technical & Operational Risk Matrix

| Potential Problem | Root Cause | Mitigation |
| :--- | :--- | :--- |
| Duplicate tokens | Concurrent mints or `COUNT(*)+1` | `QueueSession.lastTokenSeq` locked update + `UNIQUE(queueSessionId, tokenSeq)` + idempotency key |
| Oversold slots | Check-then-insert race | `SlotInstance` `FOR UPDATE` + SQL quota checks inside `withTenantTransaction` |
| Old 1:1 appointment index blocks multi-patient slot | Legacy `uniq_doctor_active_appointment_slot` | Replace cleanly with `SlotInstance` + active `(patientId, slotId)` uniqueness |
| Remote bookings occupy physical queue | Booking confused with arrival | Separate `Appointment` vs `QueueToken` (`ISSUED` until `CHECKED_IN`) |
| Walk-ins starve remote/follow-up | Static unbounded priority | `maxConsecutiveOnsite` / wait-age boost fairness policy |
| Unused reserved capacity wasted | Static quotas | Configurable `releaseUnusedAt` transfer into shared pool |
| Doctor absence / room outage | Doctor-only static schedule | `ScheduleException` + `Room` check + automatic booking pause |
| Duplicate patient records | Unverified demographics | Canonical name/phone lock + duplicate review + audited non-destructive merge |
| Cross-tenant leakage | Unscoped query / owner role | `hims_app` (`NOBYPASSRLS`) + `FORCE RLS` + `tenant-rls.pg.test.ts` |
| SSE/WebSocket pool exhaustion on Vercel | Persistent connections per viewer | `ETag`/`304` polling + CDN `s-maxage=2` first; Redis/fan-out later |
| Guest bot hoarding slots | Open unauthenticated endpoint | Rate limits, honeypot/Turnstile, phone active-booking cap, arrival grace expiry |
| Kiosk leaks patient history | Staff cookie or un-cleared form | Revocable `KioskDevice` token, zero PII on lookup, idle wipe timer |
| Printer/QR failure | Hardware disconnect | Keep valid token on screen, offer Reception reprint & manual code entry |
| Offline kiosk duplicate tokens | Uncoordinated local numbering | Idempotent retries for flaky Wi-Fi; manual Reception slip on outage |
| Failed notification | External provider outage | Outbox/async retry — never rolls back committed booking |
| Migration truncation / failure | 63-byte PG names or schema drift | Explicit `map:` names, `himss2-dev` test, rollback drill, `migrate diff --exit-code` |
| AI-generated regressions / file conflicts | Parallel uncoordinated edits | Bounded task contracts, serialized migrations, full automated test gates |

## 55. Failure-Recovery Contract
For every critical mutation, explicitly define: (1) expected success state, (2) failure state, (3) retry behavior (idempotent), (4) recovery behavior, (5) audit event, (6) user-facing message, and (7) manual fallback ([DOWNTIME_PROCEDURE.md](../infrastructure/DOWNTIME_PROCEDURE.md)).
- A failed notification never undoes a booking.
- A failed display refresh never mutates queue state.
- A failed receipt print never mints a second token.
- A failed background job recovers without duplicating its side effect.

---

# PART XVII — TESTING STRATEGY

## 56. Testing Layers
1. **Unit & Property Tests (`vitest`):** Capacity math, hybrid priority/fairness ordering, state-machine transition tables, ETA calculation, validators, RBAC, tenant context fail-closed guards.
2. **Schema & Integration Tests (`vitest`):** Strict Zod `.strict()`, route authz matrix (`47+` handlers), role DTO projections, error mapping.
3. **Real PostgreSQL Concurrency & RLS Tests (`vitest.pg.config.ts` on `himss2-dev`):** `16`-way burst for last `3` seats (`0` oversells, `0` duplicate tokens), identical idempotency-key replay, exact-once cancel release, cross-tenant `hims_app` / `hims_audit_reader` isolation, `max: 1` pool-reuse zero-leak, trigger/CHECK enforcement.
4. **Browser E2E & Accessibility (`tests/e2e/verify_browser_e2e.py`):** Full journeys (new kiosk, existing follow-up, remote guest, check-in, doctor call/complete, reception command center, doctor absence, zero-PHI TV board, `375/768/1280px` responsive, CSP nonces, AXTree/WCAG).
5. **Regression Suite:** All existing `38` suites / `208` tests stay green after every slice.

## 57. Release-Blocking Quality Gates
- Zero duplicate token numbers within a `QueueSession`.
- Zero oversold slots under concurrent bursts.
- Zero unauthorized cross-tenant reads/writes as `hims_app` / `hims_audit_reader`.
- Zero PII/PHI on `/display/[facilityCode]` or unauthenticated lookups.
- Zero `securitypolicyviolation` / console / `5xx` errors in browser E2E.
- `prisma migrate diff --exit-code` = `No difference detected.`, `verify:pg-objects`, `verify:privileges`, `verify:invariants`, and `audit:verify:exports` all exit `0`.
- Zero unresolved critical security or data-integrity findings.

---

# PART XVIII — DEPLOYMENT AND OPERATIONS

## 58. Environments
`himss2-dev` (Neon PG 18 dev branch, synthetic data) → `audit-staging` / staging hospital → single-department pilot (`General Medicine`) → production (separate Neon project / India `ap-south-1` residency before real PHI). Never test destructive DDL on production.

## 59. Monitoring
Track API latency & `5xx` rates, DB pool saturation, `55P03` lock contention, slot-capacity conflicts, token-generation errors, polling/queue freshness lag, notification retry depth, `KioskDevice` heartbeat/errors, auth failures, and cross-tenant/RBAC `403` spikes.

## 60. Backup & Recovery
Automated Neon backups/PITR, scheduled restore drills (proven on `pre-increment2-20261219` / `restore-drill-inc2-20261219`), least-privilege backup access, and hospital-approved RPO/RTO targets prior to clinical pilot.

## 61. Controlled Rollout
Development (`himss2-dev`) → Staging hospital → Single-department pilot (`General Medicine`) → Additional departments → Additional facilities → Additional hospital organizations.

---

# PART XIX — DOCUMENTATION STRUCTURE

## 62. Target Documentation Map (Coexisting Cleanly with Existing `docs/`)
Existing repository docs (`docs/decisions.md`, `docs/VERIFICATION.md`, `docs/phase17/`, `docs/clinical/`, `docs/compliance/`, `docs/infrastructure/`, `docs/security/`, `docs/finance/`, `docs/audit/`) remain authoritative — this file anchors `docs/00-PROJECT/` without breaking existing links:

```text
docs/
├── 00-PROJECT/
│   └── MASTER_ENGINEERING_BLUEPRINT.md   <-- this document
├── phase17/PHASE17_ARCHITECTURE.md       <-- locked Phase 17 technical spec
├── clinical/CLINICAL_HAZARD_REGISTER.md  <-- executable hazard log (UNVALIDATED)
├── compliance/INDIA_REGULATORY_MATRIX.md <-- DPDP / CERT-In / ABDM tracker
├── infrastructure/DOWNTIME_PROCEDURE.md  <-- manual fallback & recovery SOP
├── decisions.md                          <-- ADR-001..ADR-029 (next: ADR-030+)
├── VERIFICATION.md                       <-- executed test, CI & rollout evidence
├── api.md / openapi.yaml / database.md / architecture.md / security.md
└── audit/                                <-- 14 historical security/QA audit reports
```

---

# PART XX — ARCHITECTURE DECISION RECORDS

## 63. Blueprint ADR Crosswalk (Mapped onto Existing `docs/decisions.md`)

Do **not** overwrite existing `ADR-001`–`ADR-029`. Record new OPD/Queue decisions sequentially starting at **`ADR-030`**:

| Blueprint ID | Decision | Repo Status / Target ADR |
| :--- | :--- | :--- |
| BP-ADR-001 | Modular monolith (`src/services/`) | Adopted (`ADR-001`+, preserved) |
| BP-ADR-002 | PostgreSQL source of truth | Adopted (existing baseline) |
| BP-ADR-003 / 014 | Multi-tenant foundation + `ENABLE`/`FORCE RLS` | **Implemented (`ADR-029`, `06af0d8`)** |
| BP-ADR-004 | Separate `Patient`, `Appointment`, and `QueueToken` IDs | Target **`ADR-030`** (Slice A/B) |
| BP-ADR-005 | Separate `Appointment.status` and `QueueToken.status` | Target **`ADR-030`** (Slice B) |
| BP-ADR-006 | Unified hybrid priority queue + anti-starvation fairness | Target **`ADR-030`** (Slice B) |
| BP-ADR-007 | Transactional token allocation (`QueueSession.lastTokenSeq`) | Target **`ADR-030`** (Slice B) |
| BP-ADR-008 | Transactional outbox for async events | Target `ADR-031` (Phase B workers) |
| BP-ADR-009 | `ETag`/`304` polling first on Vercel → SSE/Redis when scale justifies | Target **`ADR-030`** (replaces SSE-first for serverless) |
| BP-ADR-010 / 013 | Admin-controlled versioned schedules & channel quotas | Target **`ADR-030`** (Slice A) |
| BP-ADR-011 | Controlled guest identity linking + `KioskDevice` token | Target **`ADR-030`** (Slice D) |
| BP-ADR-012 | Human-controlled `EMERGENCY` clinical escalation | Target **`ADR-030`** (Slice B/C) + `ADR-029` |
| BP-ADR-015 | Durable notification jobs (`VerificationProvider` stub first) | Target `ADR-031` (Phase B) |

---

# PART XXI — DEFINITION OF DONE

## 64. Feature-Level Completion
A feature is done **only** when: requirements implemented, Zod + server validation active, RBAC + RLS enforced, DB constraints verified, real API wired (loading/error/empty states), unit + PG + browser tests pass, `QueueEvent`/`AuditLog` verified, zero unresolved regressions, and docs updated.

## 65. First Integrated HIMSS 2.0 OPD Demonstration Milestone
End-to-end verification on `himss2-dev`:
1. Create Hospital A and Hospital B with independent departments (`General Medicine`, rooms).
2. Assign a doctor (including one dual-facility doctor) and room.
3. Configure a date-specific schedule (`60` daily slots across `09:00–13:00` with editable on-site, follow-up, and remote quotas + `releaseUnusedAt`).
4. Register a new walk-in patient via `/kiosk` (`KioskDevice` token, thermal receipt preview + local SVG QR).
5. Register an existing returning patient for `SCHEDULED_FOLLOWUP` (linked history visible strictly to authenticated doctor, not on kiosk!).
6. Book a remote guest appointment via `/book` (stays `BOOKED`/`CONFIRMED`, absent from active physical queue).
7. Check in the remote patient via QR / Reception → enters `WAITING` queue.
8. Verify doctor dashboard orders checked-in tokens under hybrid priority + anti-starvation fairness.
9. Call next → live patient tracker (`/queue/[code]`) & zero-PHI waiting TV (`/display/[facilityCode]`) update accurately.
10. Complete consultation (with allergy check & immutable signing post-Slice E) and write `QueueEvent` + `AuditLog`.
11. Prove Hospital B cannot read/mutate Hospital A's patients, schedules, slots, tokens, or audit records under `hims_app`.

---

# PART XXII — IMMEDIATE EXECUTION PLAN

## 66. Engineering Sequence (Reconciled with `06af0d8`)

| ID | Task | Priority | Status / Dependency |
| :--- | :--- | :--- | :--- |
| `HIMSS-001`–`003` | Repository audit, architecture & schema mapping | Critical | **DONE** (`06c03ca` / `VERIFICATION.md`) |
| `HIMSS-004`–`007` | Multi-tenant architecture, `ADR-029`, schema, RLS, RBAC, `tenant-rls.pg.test.ts` | Critical | **DONE** (`06af0d8` on `himss2-dev`) |
| `HIMSS-008` | Active-facility switcher + `DashboardAuthProvider` badge (`Step 3`) | High | **NEXT** (Slice A) |
| `HIMSS-009` | `Room`, `PriorityPolicy`, `ScheduleTemplate`, `ScheduleException`, `SlotInstance`, `QueueSession` + Admin UI | Critical | Slice A (`008`) |
| `HIMSS-010` | `QueueToken`, `QueueEvent`, `KioskDevice`, nullable `createdById`, atomic token minting & anti-starvation queue | Critical | Slice B (`009`) |
| `HIMSS-011` | Doctor queue controls & Reception command center | High | Slice C (`010`) |
| `HIMSS-012` | `/kiosk`, `/book`, `/queue/[code]`, `/display/[facilityCode]` (`English`/`Hindi`, SVG QR, thermal print) | High | Slice D (`010`–`011`) |
| `HIMSS-013` | OPD Clinical Safety (`PatientAllergy`, `PatientVital`, `ConsultationAmendment`, `Patient` merge) + `WaitlistEntry` | Critical | Slice E (`010`–`012`) |

---

# PART XXIII — MASTER INSTRUCTIONS FOR THE ENGINEERING ORCHESTRATOR

## 67. Governing Orchestrator Directive
1. **Role:** Principal software architect, technical lead, and supervised engineering orchestrator evolving `HarshkumarG007/HIMSS` into HIMSS 2.0.
2. **Current Entry Point:** Start from `feat/himss-2-clinical-foundation` (`06af0d8`), **not** from scratch — Phase 0 and Phase 1 are already verified on `himss2-dev`.
3. **First Step Before Slice A:** Draft **`ADR-030`** in [decisions.md](../decisions.md) locking: (a) vertical slice order, (b) `VerificationProvider` demo stub vs SMS gateway + `KioskDevice` auth, (c) default `maxConsecutiveOnsite` fairness rule, and (d) `ETag`/`304` polling before SSE/Redis.
4. **Core Guarantees:** Preserve all existing modules & `208` baseline tests; enforce tenant-scoped `withTenantTransaction` + `ENABLE`/`FORCE RLS` on every new table; keep business logic server-side; allocate capacity & tokens atomically in PostgreSQL; keep clinical escalation human-controlled; never expose PII/PHI on kiosks or TV displays; never commit secrets or use real PHI; never touch `main`, `v0.1.0-rc.1`, or Neon `production` without explicit approval.
5. **Reporting Format:** After every slice/task, report inspected files, created/modified files, design rationale, DB migrations/rollbacks, exact commands & test results, issues found/fixed, remaining risks, and the next recommended task.

```text
[DONE]  REPOSITORY DISCOVERY (06c03ca)
          |
[DONE]  MULTI-TENANT RLS FOUNDATION (06af0d8, himss2-dev)
          |
[NEXT]  SLICE A: FACILITY SWITCHER + SCHEDULING & CAPACITY ENGINE
          |
        SLICE B: ATOMIC TOKEN ENGINE + HYBRID PRIORITY QUEUE
          |
        SLICE C: DOCTOR & RECEPTION COMMAND CENTERS
          |
        SLICE D: KIOSK + REMOTE GUEST + LIVE QUEUE + ZERO-PHI DISPLAY
          |
        SLICE E: OPD CLINICAL SAFETY (STEP 4) + INTELLIGENT WAITLIST
          |
        ANALYTICS, SECURITY/LOAD HARDENING & CONTROLLED PILOT
```

> **Governing Principle:** Build a hospital platform that stays correct when real patients, real doctors, concurrent registrations, resource shortages, network drops, and changing schedules collide — while keeping every clinical decision under qualified human control.
