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
- **Milestone 01 — Reliable Payment Idempotency (`ab92ed1` on `main` & live prod):**
  - Implemented nullable `Payment.idempotencyKey` (`VARCHAR(128)`) + `Payment.requestHash` (`VARCHAR(64)` SHA-256), composite unique index `Payment_billId_idempotencyKey_key`, SQL `CHECK`s (`Payment_idempotency_key_len`, `Payment_request_hash_present`) in `20261217030000_payment_idempotency`, lock-free pre-TX replay path + in-TX lock-first replay check (`billing-service.ts`), `200 OK` + `Idempotency-Replayed: true` HTTP semantics, `PayAttemptKeyRef` retry persistence + Add Charge grid polish in `billing/[id]/page.tsx`, and permanent ledger-tied retention in `docs/finance/PAYMENT_IDEMPOTENCY.md`.
- **Milestone 02 (Stages 2–4 Security Hardening & DR Drill):**
  - Hardened `prevent_audit_log_mutation()` (`pg_has_role(..., table_owner_oid, 'MEMBER')`) & revoked `PUBLIC` schema/object grants in `20261217040000_privilege_separation_audit_guard`.
  - Provisioned `hims_app` (restricted CRUD + append-only `AuditLog`/`Payment`/`Consultation`/`PrescriptionItem`/`Discharge`) and `hims_audit_reader` (`SELECT` on `"AuditLog"` only) on Neon `audit-staging` and `production`, stripped Neon's blanket `ALTER DEFAULT PRIVILEGES`, enforced closed-world matrix via `prisma/sql/privilege-separation.sql` & `scripts/verify-privileges.ts`, and documented emergency rollback in `prisma/sql/rollback-privilege-separation.sql`.
  - Executed Neon snapshot restore drill (`snap-billowing-river-avk96bsl` -> `br-nameless-hat-avzn0c3q`, verifying `verify:invariants`, `6 -> 8` forward migrations, idempotent `db:privileges:apply` × 2, rollback SQL verification, and re-hardening -> `docs/operations/DISASTER_RECOVERY.md`).
  - Added `[DB_SECURITY_ALERT]` and `[DB_CONNECTIVITY_ALERT]` structured JSON runtime alerts in `src/lib/api-response.ts` and `src/app/api/health/route.ts` (`tests/unit/api-response-alerts.test.ts`). Full suite expanded to `23` suites / `140` tests (`18` Vitest files / `101` tests + `5` real PostgreSQL suites / `39` tests).
  - Created fresh pre-cutover production snapshot `snap-nameless-cherry-avm91iis`, deployed `20261217040000`, applied `db:privileges:apply` & `verify:privileges` on `production`, confirmed zero-write `42501` probes, and cleanly cut over Vercel `DATABASE_URL` to `hims_app`.
- **Milestone 03 — Tamper-Evident External Audit Exports (`main`):**
  - Built deterministic canonical JSONL exporter (`src/lib/audit-export.ts`, `scripts/export-audit-logs.ts`) authenticating strictly as `hims_audit_reader`, ordering records stably `(createdAt ASC, id ASC)`, chaining SHA-256 hashes from genesis `0{64}` or incremental prior manifests, and signing outside Neon via `Ed25519` or `HMAC-SHA256`.
  - Built independent zero-DB verifier (`scripts/verify-audit-export.ts` -> `npm run audit:verify`) + CI `pg-verify` drill (unsetting `DATABASE_URL` prior to verification), plus full tamper & PG suite (`tests/unit/audit-export.test.ts` + `tests/pg/audit-export.pg.test.ts`) and `docs/security/AUDIT_EXPORT_VERIFICATION.md` (`ADR-019`). Full test suite verified at `25` suites / `145` tests (`19` Vitest files / `105` tests + `6` real PostgreSQL suites / `40` tests).
- **Milestone 04 — Reproducible Performance Laboratory:**
  - Authored standard `k6` script (`tests/perf/himss-load.k6.js`), pure quantile/telemetry module (`src/lib/perf-metrics.ts`, `tests/unit/perf-metrics.test.ts`), HTTP/telemetry runner (`scripts/perf-lab.ts`), and local Postgres 18.6 harness (`scripts/run-local-perf-harness.ts`).
  - Executed `24,759` real requests across `10 -> 25 -> 50 -> 100 -> 150` VUs + `50`-way payment storm (`128.15ms`, `1`× `201`, `49`× `200`, `0`× `5xx`) + `30`-way bed `NOWAIT` race (`74.26ms`, `1`× `201`, `29`× `409`, `0`× `5xx`), documenting exact `37`-conn pool cap and `UhidCounter` lock serialization bottlenecks + post-load invariant & `7,415`-record audit chain proof in `docs/performance/PERFORMANCE_LAB_REPORT.md` (`26` suites / `147` tests total).
- **Milestone 05 — Source-Backed Architecture Interview Preparation & Vercel Storage Optimization:**
  - Created `docs/interview/ARCHITECTURE_INTERVIEW_GUIDE.md` covering `50` technical Q&As (`Q01–Q50`) verified strictly against source code, migrations, benchmarks, and explicit limitations.
  - Decoupled `src/proxy.ts` from `@/lib/auth` (`prisma`) via zero-DB `src/lib/session-token.ts` (`ADR-020`, shrinking Vercel `_middleware` `32.25 MB × 8` -> `0.24 MB × 8` and total deploy `323.12 MB -> 67.03 MB`), configured `commandForIgnoringBuildStep` via `scripts/vercel-ignore-build.sh`, and pruned stale deployments.
  - Replaced `UhidCounter` / `BillCounter` hot-path `UPSERT` row locks with lock-free PostgreSQL `uhid_seq` / `bill_seq` (`ADR-021`, `USAGE, SELECT`-only grants for `hims_app`), cutting `50`-VU lock waits `30 -> 3` and `p99` `1,195.14ms -> 264.64ms`, expanding total suite to `27` files / `150` tests (`110` Vitest + `40` real PG), cleaning temporary Neon DR branches, and writing [`docs/SHOWCASE_OUTREACH.md`](SHOWCASE_OUTREACH.md).
- **Phase 12 — Admin Tamper-Evident Audit Export & Prisma `7.10.1` Driver-Adapter Upgrade:**
  - Implemented `GET /api/audit-logs/export` (`ADMIN`-only `audit:read`, `no-store`) and `/audit-logs` Tamper-Evident Export Panel (`WebCrypto` SHA-256 chain verification + `records.jsonl`/`manifest.json`/`public-key.pem` download + `AUDIT_LOG_EXPORTED` ledger trace, `ADR-023`), preserving Milestone 03 runtime key separation cleanly.
  - Upgraded to Rust-free `prisma@7.10.1` / `@prisma/client@7.10.1` / `@prisma/adapter-pg@7.10.1` / `pg@8.23.1` (`prisma.config.ts`, `provider = "prisma-client"`, `moduleFormat = "cjs"`, `createPgPrismaClient` factory, zero `.node` query-engine traces, resolving `deepmerge-ts` advisory), verified and hardened via real Neon `audit-staging` PG tests (`rate-limit.ts` `::timestamp(3)` `42804` cast, `extractP2002TargetString` `driverAdapterError` parsing, sequential `billing-service` TX writes, IPv4-first DNS, `sslmode=verify-full`, global `transactionOptions`), achieving `29` test suites / `157` tests (`23` Vitest / `117` + `6` real PG / `40`) and passing local PG 18.6 `10 -> 150` VU Performance Harness (`0%` `5xx`).
- **Next Optional Action (User):**
  - Record final 3–5 minute live walkthrough video (`docs/submission.md`).
