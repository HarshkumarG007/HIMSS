# Architecture & Technical Decisions Log (`decisions.md`)

## ADR-001: Modular Monolith with Next.js App Router + TypeScript
- **Date:** 15 Dec 2026
- **Status:** Accepted
- **Context:** 48-hour deadline requires a full-stack responsive UI, connected REST APIs, DB persistence, and public cloud deployment.
- **Decision:** Build a single Next.js App Router + TypeScript application with REST API Route Handlers (`src/app/api/*`) and a separated `src/services/*` domain layer.
- **Consequences:** Eliminates CORS/cross-origin cookie setup, shares Zod validation schemas across client and server, and deploys to a single Vercel URL while still exposing standard JSON REST endpoints.

## ADR-002: Package Manager Selection (`npm`)
- **Date:** 15 Dec 2026
- **Status:** Accepted
- **Context:** Environment audit showed `node v22.17.0` and `npm 11.4.2` operate smoothly in the workspace sandbox, whereas `pnpm` failed to read user-level config (`Access is denied` on `AppData\Local\pnpm\config\config.yaml`).
- **Decision:** Standardize on `npm` (`package-lock.json`) for deterministic installs, builds, and CI/test execution.
- **Consequences:** Reliable local and cloud builds with zero sandbox friction.

## ADR-003: PostgreSQL + Prisma ORM with Raw Partial Unique Indexes
- **Date:** 15 Dec 2026
- **Status:** Accepted
- **Context:** Preventing duplicate active bed allocations and double-booked active doctor slots under concurrent requests requires DB-level enforcement, not just JS checks.
- **Decision:** Use PostgreSQL + Prisma ORM, supplemented by PostgreSQL partial unique indexes inside Prisma SQL migrations:
  - `Admission(bedId) WHERE status = 'ADMITTED'`
  - `Admission(patientId) WHERE status = 'ADMITTED'`
  - `Appointment(doctorId, scheduledAt) WHERE status <> 'CANCELLED'`
- **Consequences:** Prevents race-condition corruption at the database level while keeping Prisma ergonomic for CRUD and `$transaction`.

## ADR-004: Monetary Values Stored in Integer Paise
- **Date:** 15 Dec 2026
- **Status:** Accepted
- **Context:** Floating-point arithmetic causes rounding errors in itemized billing, discounts, taxes, and outstanding balances.
- **Decision:** Store all monetary fields as integer paise (`100 paise = ₹1.00`) and tax rates in basis points (`bps`, e.g., `500 = 5.00%`). Always recompute bill summaries from persisted `BillItem` and `Payment` rows inside DB transactions.
- **Consequences:** Exact financial math with a single source of truth.

## ADR-005: Active MVP Role Set (`ADMIN`, `RECEPTION`, `DOCTOR`)
- **Date:** 15 Dec 2026
- **Status:** Accepted
- **Context:** Assignment mandates `Admin` and `Reception` and recommends `Doctor`, `Nurse`, `Billing`, `Lab` if time permits. Step 3 of the core workflow explicitly tests Doctor consultation.
- **Decision:** Implement `ADMIN`, `RECEPTION`, and `DOCTOR` as first-class roles with dedicated demo logins; defer `NURSE`, `BILLING`, and `LAB` unless core workflow, tests, and deployment finish early.
- **Consequences:** Demonstrates multi-role clinical + administrative RBAC cleanly without diluting focus on the 8-step core workflow.

## ADR-006: Audited Admin Override for Unpaid Discharge
- **Date:** 15 Dec 2026
- **Status:** Accepted
- **Context:** Assignment requires blocking discharge when dues remain unless an authorized Admin override is explicitly implemented and audited.
- **Decision:** Block discharge with `409 Conflict` whenever `balancePaise > 0`. Allow discharge with pending dues **only** when `user.role === 'ADMIN'`, `allowPendingDuesOverride === true`, and a non-empty `overrideReason` (>= 10 chars) is provided, persisting an `AuditLog` entry and setting `Discharge.adminOverrideUsed = true`.
- **Consequences:** Satisfies strict financial safety for Reception while demonstrating auditable governance for Admin.
