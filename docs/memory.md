# Persistent Project Context (`memory.md`)

## 1. Project Overview

- **Project:** HIMSS Portal (Hospital Information & Management System)
- **Author:** Harsh Kumar Gupta (`HarshkumarG007`)
- **Workspace:** `c:\Users\Lenovo\Downloads\HIMSS`

## 2. Current Development Phase & Status

- **Completed Phases:**
  - Phase 1: Project Inspection & Requirements Audit
  - Phase 2: Requirements & Workflows (`PRD.md`)
  - Phase 3: Architecture & Database (`architecture.md`, `database.md`, `api.md`, `security.md`, `decisions.md`)
  - Phase 4: UI/UX & Engineering Standards (`design.md`, `rules.md`, `testing.md`, `deployment.md`, `task.md`, `memory.md`)
  - Phase 5 (Code & Config Foundation): Git repo (`origin -> https://github.com/HarshkumarG007/HIMSS.git`), Next.js 16.5.1 + React 19.3.1 + Tailwind CSS 4.3.5 + Prisma 6.19.3 + Vitest 5.1.2 scaffolded, Prisma schema & initial SQL migration (`20261215000000_init`) with 3 partial unique indexes generated, synthetic `seed.ts` written, auth/RBAC/error/money/UHID utilities implemented.
  - Phase 6 (Core Development & UI/API Integration): Implemented all shared Zod validators (`src/validators/*`), all 9 transactional domain services (`src/services/*`), all 24 protected REST API route handlers (`src/app/api/**`), responsive role-aware shell (`AppShell.tsx`), and full UI pages (`/dashboard`, `/patients`, `/patients/[id]`, `/appointments`, `/consultations`, `/wards`, `/admissions`, `/billing`, `/billing/[id]`, `/discharges`, `/reports`, `/doctors`, `/users`, `/audit-logs`), plus `README.md`.
- **Optional Verification Items:**
  - Optionally enable Chrome remote debugging (`chrome://inspect/#remote-debugging`) to capture an automated browser UI/responsive verification pass and screenshots on `https://himss-portal.vercel.app`.
- **Implemented Code Modules:** Full-stack Auth/Users, Patients/Profile, Doctors, Appointments, Consultations/Prescriptions, Wards/Beds, IPD Admissions, Itemized Billing/Payments, Discharge/Bed Release, Dashboard/Reports, Audit Logs.

## 3. Key Technical & Database Decisions

- **Stack:** Next.js 16.5.1 (App Router) + TypeScript + Tailwind CSS 4 + Prisma 6.19.3 + PostgreSQL + `npm` (Node v22.17.0, npm 11.4.2 verified).
- **Monolith:** Single modular Next.js app with `src/services/*` business layer and `/api/*` REST route handlers.
- **Database Integrity:** PostgreSQL partial unique indexes (`Appointment`, `Admission`) + additive SQL `CHECK` constraints (`20261216000000_financial_check_constraints` on `BillItem`, `Bill`, `Payment`, `Discharge`) + canonical `SELECT ... FOR UPDATE` row locking (`Bill -> Admission -> Bed` in `src/lib/db-locks.ts`).
- **Billing Accuracy:** Integer paise for all money fields (`100 paise = ₹1.00`), pure string decimal parsing (`rupeesToPaise`, `percentToBps`), integer half-up tax division, and single-source-of-truth transactional recalculation.
- **Roles:** `ADMIN`, `RECEPTION`, and `DOCTOR` in MVP; `NURSE`, `BILLING`, and `LAB` deferred post-core workflow.
- **Discharge Policy:** Unpaid discharge blocked (`409`) by default; explicit `ADMIN` override allowed only with reason logged in `AuditLog`.
- **Windows Sandbox Build Note:** Turbopack hits `os error 5` (junction creation denied) in the Windows sandbox; `npm run build:webpack` (`next build --webpack`) succeeds cleanly locally, while default `npm run build` remains intact for Linux/Vercel deployments.

## 4. Environment Audit Notes & Known Constraints

- `pnpm -v` fails inside the Windows sandbox (`Access is denied` on `AppData\Local\pnpm\config\config.yaml`) -> using `npm` consistently.
- Host Windows PostgreSQL processes already occupy ports `5432` and `5433`, so `docker-compose.yml` maps the project's Docker PostgreSQL 16 container (`hims_postgres`) to `127.0.0.1:55432`.
- Automated Chrome DevTools browser verification requires Chrome running with remote debugging enabled (`chrome://inspect/#remote-debugging`).

## 5. Testing & Deployment Status

- **Testing & Security Hardening (Batches A–C):**
  - **Batch A (Security & Ops Safeguards):** Guarded `scripts/reset-demo.ts` via `assertSafeDemoReset` (`ALLOW_DEMO_RESET=true`, `NODE_ENV=production` refusal, `CONFIRM_DB_HOST` for non-local databases), added HTTP security headers in `next.config.ts`, `Cache-Control: no-store` headers in `src/lib/api-response.ts`, `force-dynamic` on parameterless API routes, `.strict()` Zod write schemas, and automated route-scan + `passwordHash` zero-leak tests (`tests/integration/security-routes.test.ts`, `tests/unit/db-safety.test.ts`).
  - **Batch B (DB Locking, Constraints & Financial Math):** Added `src/lib/db-locks.ts` (`Bill -> Admission -> Bed` `FOR UPDATE`), applied additive SQL `CHECK` constraints migration `20261216000000_financial_check_constraints` to Neon without resetting data, switched tax division to integer half-up & UI forms to `rupeesToPaise`/`percentToBps`, and verified concurrency races & rollback integrity (`tests/integration/concurrency-locks.test.ts`).
  - **Batch C (Clinical UX & Accessibility):** Added `Skip to content` landmark, tablet icon rail (`AppShell.tsx`), semantic non-color `StatusBadge` icons, `aria-busy` `LoadingSkeleton`s, Escape-key handling (`ConfirmModal.tsx`), picker-mode `BedPickerBoard` (`admissions/page.tsx`), 6-stage `JourneyRail` (`patients/[id]/page.tsx`), and live 10-char counter + audit acknowledgement on `discharges/page.tsx`.
  - **Stage D Security, Privacy & Concurrency Audit Remediation (`R-01`–`R-12`):** Executed full Black-Box, White-Box, Grey-Box, and real-PostgreSQL concurrency audits on isolated Neon branch `audit-staging` (`br-wild-block-av7xfwnw`), then shipped `ca2a423` (strict doctor patient/admission/clinical/billing isolation), `fa63d00` (`lockBedNowait` + single CAS `8`-way bed race `0`× `500`, pre-validated `422` discount bounds, canonical `+91`/`0` Indian phone deduplication), and `67ad5fd` (additive migration `20261216100000_auth_audit_security_hardening` adding `User.sessionVersion`, `LoginAttempt` throttling, and `trg_audit_log_immutable` trigger; `Sec-Fetch-Site`/CSP; `getSafePostLoginPath`; expanded `AuditLog` events; `appointments:status_own` parity; `limit <= 100` bounds; `zod@4.6.7`; `<SkeletonTable />`/`htmlFor`/`role="alert"` a11y; `.github/workflows/ci.yml`).
  - Full suite passing: `npm run typecheck`, `npm run lint`, `npx vitest run` (`12` files, `71/71` tests), `npm run build` (`45` routes), `audit-staging` security/concurrency suite (`13/13` checks passing), and additive `production` Neon migration (`20261216100000_auth_audit_security_hardening` + `npm run verify:invariants`).
- **Live Production E2E (`BASE_URL=https://himss-portal.vercel.app npm run verify:e2e`):** Passed all 8 clinical workflow steps + RBAC (`401`/`403`) + conflict (`409`) + audited Admin discharge override (`DISCHARGE_DUES_OVERRIDE` in `/api/audit-logs`) against live Vercel production + **Neon PostgreSQL (`raspy-fire-63347580`)**.
- **SSR & Protected Route Rendering:** Verified unauthenticated redirects (`307`) on all protected routes and authenticated `200 OK` rendering across all frontend routes.
- **Production Cutover & Portfolio Polish (`main = a60847e`+):**
  - Pushed backup branch `release/gate4-candidate` (`49886997620` CI green), created Neon pre-migration snapshot `snap-little-lake-avsrlnur` on `br-snowy-mountain-avv99u0g`, deployed all `3` additive E1/Gate-3 migrations (`6` total), verified `PG_OBJECTS OK` & `INVARIANTS OK`, promoted `main` (`49892022493` CI green, `/icon.svg` `200`, live `/api/health` `200`), and passed live Chrome (`22` viewport checks, `0` errors) + live RBAC/DTO/revocation checks on `https://himss-portal.vercel.app`.
  - Captured `7` live showcase screenshots into `docs/screenshots/`, embedded them in `README.md`, and finalized the timed recording script & submission draft in `docs/submission.md`.
- **Milestone 01 — Reliable Payment Idempotency (`main`):**
  - Implemented nullable `Payment.idempotencyKey` (`VARCHAR(128)`) + `Payment.requestHash` (`VARCHAR(64)` SHA-256), composite unique index `Payment_billId_idempotencyKey_key`, SQL `CHECK`s (`Payment_idempotency_key_len`, `Payment_request_hash_present`) in `20261217030000_payment_idempotency`, lock-free pre-TX replay path + in-TX lock-first replay check (`billing-service.ts`), `200 OK` + `Idempotency-Replayed: true` HTTP semantics, `PayAttemptKeyRef` retry persistence + Add Charge grid polish in `billing/[id]/page.tsx`, and `docs/finance/PAYMENT_IDEMPOTENCY.md`.
  - Verification expanded to `21` suites / `133` automated tests (`17` Vitest files / `99` tests including deterministic `P2028` timeout recovery + `4` real PostgreSQL suites / `34` tests including `10`-way simultaneous burst, distinct-key multiple partial payments, keyless legacy coexistence, rollback retry recovery, and `55P03` lock-timeout retry recovery) plus permanent ledger-tied retention policy documented in `docs/finance/PAYMENT_IDEMPOTENCY.md`.
- **Next Recommended Task:**
  - Execute Milestone 02 (Neon backup/restore drill & `DISASTER_RECOVERY.md`) or continue Phase 1/2 reliability milestones.
