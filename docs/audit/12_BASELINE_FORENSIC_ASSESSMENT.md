# 12 — Phase Zero Baseline Forensic Assessment & G0 Reproducible Baseline Report

**Repository:** `HarshkumarG007/HIMSS` (`c:\Users\Lenovo\Downloads\HIMSS`)  
**Remote Baseline (`origin/main`):** `4325910`  
**Local Branch & Working Tree State (`main`):** `## main...origin/main [ahead 1]` — local commit `0cae410` ahead of `origin/main`, plus uncommitted working-tree rewrite `M README.md` (preserved untouched throughout Phase Zero/G0).  
**Production Deployment Snapshot (`get_deployment`):** Vercel `himss-portal` (`dpl_BcgijaQ8cvLeZBCpE88eKaDifMmt`, `READY`, commit `4325910`, region `iad1`, Node `26.x`).  
**Assessment Scope:** Phases Zero (Repository Forensics) & One (`G0` Reproducible Baseline) — **zero application, schema, migration, or production database changes made.**  
**Date:** `2026-12-16`

---

## 1. Verified Environment & Toolchain Versions

| Component | Declared Spec (`package.json` / Repo) | Verified Local / Cloud Version | Verification Method |
| :--- | :--- | :--- | :--- |
| **Node.js** | CI `22` / Vercel `26.x` | `v22.17.0` (`win32-x64`) | `node -v` |
| **npm** | Bundled | `11.4.2` | `npm -v` |
| **TypeScript** | `^5.8.3` | `5.9.3` | `tsc --version` |
| **Next.js** | `^16.5.1` | `16.5.1` (`eslint-config-next` `16.5.1`) | `node_modules/next/package.json` |
| **React / React DOM** | `^19.3.1` | `19.3.1` | `node_modules/react/package.json` |
| **Prisma / `@prisma/client`** | `^6.19.3` (`devOptional: true` in lockfile) | `6.19.3` (Engine `c2990dca...`, PSL `7.1.1-3`) | `prisma --version` / `package-lock.json#L7576` |
| **PostgreSQL (Cloud)** | Neon Serverless (`raspy-fire-63347580`) | `PostgreSQL 18.7 (aarch64-unknown-linux-gnu)` | Neon MCP `SELECT version()` (`production` & `audit-staging`) |
| **PostgreSQL (Local)** | `postgres:16-alpine` (`docker-compose.yml` port `55432`) | Docker Engine **offline**; host Windows services listening on `5432`, `5433` | `docker version` & `Get-NetTCPConnection` |
| **Zod** | `^4.6.7` | `4.6.7` | `node_modules/zod/package.json` |
| **Vitest** | `^5.1.2` | `5.1.2` | `vitest --version` |
| **ESLint / Tailwind** | `^9.25.0` / `^4.3.5` | `9.39.5` / `4.3.5` | `node_modules/*/package.json` |

### Environment Variables & Secrets Hygiene
- `.env.example` contains placeholders only (`DATABASE_URL`, `AUTH_SECRET`, `DEFAULT_TAX_RATE_BPS`, `NODE_ENV`).
- `.env` is gitignored (`.gitignore` lines `13`, `32`) and contains keys `DATABASE_URL`, `AUTH_SECRET`, `NODE_ENV`, `DATABASE_URL_UNPOOLED`, `NEON_BRANCH`, `NEON_BRANCH_ID`, `NEON_FUNCTION_HOST_SUFFIX` (values withheld).
- Local Vercel link (`.vercel/project.json`) points to project `himss-portal` (`prj_yOsMlAObua1gq1rZUIQXHo8qU3sP`), `webAnalytics.enabledAt: null`, `ssoProtection` enabled except custom domains (`himss-portal.vercel.app`).

---

## 2. Verified Repository Code & Schema Inventory

| Layer / Artifact | Verified Count | Verified Evidence / Notes |
| :--- | ---: | :--- |
| **Next.js App Router Pages (`page.tsx`)** | `16` | `/` (redirect), `/login`, plus `14` dashboard views under `src/app/(dashboard)/` (with `dashboard/loading.tsx`) |
| **Shared UI Components (`src/components/*.tsx`)** | `7` | `AppShell`, `BedPickerBoard`, `ConfirmModal`, `JourneyRail`, `LoadingSkeleton`, `LogoutButton`, `StatusBadge` |
| **API Route Files (`src/app/api/**/route.ts`)** | `28` | Matches all `28` paths documented in `docs/openapi.yaml` |
| **Exported HTTP Handlers (`GET/POST/PUT/PATCH/DELETE`)** | `40` | **`37`** guarded handlers (`requireAuth` / `requireRole`) + **`3`** public/session handlers (`GET /api/health`, `POST /api/auth/login`, `POST /api/auth/logout`). *(Matches `40` OpenAPI operations; `docs/postman_collection.json` holds `20` starter requests.)* |
| **Domain Services (`src/services/*.ts`)** | `9` | `appointment`, `billing`, `consultation`, `dashboard`, `discharge`, `doctor`, `patient`, `user`, `ward-admission` |
| **Zod `.strict()` Validators (`src/validators/*.ts`)** | `9` | `appointment`, `auth`, `billing`, `common`, `consultation`, `discharge`, `doctor`, `patient`, `ward-bed` |
| **Shared Utilities (`src/lib/*.ts`)** | `16` | `api-response`, `auth`, `client-api`, `db-locks`, `db-safety`, `errors`, `format`, `ist`, `money`, `password`, `prisma`, `rate-limit`, `rates`, `rbac`, `redirect`, `uhid` |
| **Prisma Models / Enums (`prisma/schema.prisma`)** | `17` / `10` | `User`, `Doctor`, `Patient`, `UhidCounter`, `BillCounter`, `Appointment`, `Consultation`, `PrescriptionItem`, `Ward`, `Bed`, `Admission`, `Bill`, `BillItem`, `Payment`, `Discharge`, `AuditLog`, `LoginAttempt` |
| **SQL Migrations (`prisma/migrations/*`)** | `3` | `20261215000000_init`, `20261216000000_financial_check_constraints`, `20261216100000_auth_audit_security_hardening` |
| **SQL Partial Unique Indexes / `CHECK`s / Triggers** | `3` / `12` / `1` | `uniq_doctor_active_appointment_slot`, `uniq_active_admission_bed`, `uniq_active_admission_patient`; `12` CHECKs on `BillItem`/`Bill`/`Payment`/`Discharge`; trigger `trg_audit_log_immutable` (`AuditLog`) |
| **Vitest Suites / Test Cases** | `12` / `71` | `8` unit files (`39` tests) + `4` integration files (`32` tests — **Prisma mocked via `txMock`/`prismaMock`**) |
| **Audit & Engineering Docs (`docs/`)** | `15` + `11` | `15` spec/guide/API files under `docs/` + `11` Stage A–D audit reports (`01`–`11`) under `docs/audit/` |

---

## 3. Phase One (`G0`) — Reproducible Baseline Execution

All non-destructive local checks were executed against the repository baseline, and migration/seed/invariant deployment was verified cleanly against a fresh empty PostgreSQL `18.7` database **`himss_g0_empty`** on Neon branch `audit-staging` (`br-wild-block-av7xfwnw`, dropped immediately after verification; `production` `br-snowy-mountain-avv99u0g` untouched).

| G0 Step / Command | Target Environment | Exit Code | Observed Result & Root Cause Notes |
| :--- | :--- | :---: | :--- |
| `npx prisma validate` | Local `prisma/schema.prisma` | **`0`** | Valid schema (`warn: package.json#prisma is deprecated and will be removed in Prisma 7`). |
| `npm run typecheck` (`tsc --noEmit`) | Local workspace | **`0`** | Zero TypeScript errors (`strict: true`). |
| `npm run lint` (`eslint`) | Local workspace | **`0`** | Zero ESLint errors or warnings. |
| `npm test` (`vitest run`) | Local workspace | **`0`** | **`12` test files / `71` tests passing** (`1.07s`, `0` skipped, integration suites mocked). |
| `npm run build` (`next build` Turbopack) | Local Windows sandbox | **`1`** | **Environment failure (pre-existing Windows issue documented in `ADR-009`):** `TurbopackInternalError: failed to create junction point ... Access is denied. (os error 5)` on `@prisma/client` symlink creation. |
| `npm run build:webpack` (`next build --webpack`) | Local Windows sandbox | **`0`** | Compiled all **`45` routes** cleanly (`16` pages + `/_not-found` + `28` API routes; `5.1s` compile, `2.6s` TS, `329ms` static pages). |
| `npx prisma migrate deploy` | Empty Neon DB (`himss_g0_empty`) | **`0`** | Applied all **`3` migrations** sequentially from empty DB (`20261215000000_init`, `20261216000000_financial_check_constraints`, `20261216100000_auth_audit_security_hardening`). Verified `3` partial indexes, `12` CHECKs, and `1` trigger active via SQL catalog query. |
| `npx prisma migrate diff --from-schema-datasource ... --to-schema-datamodel ... --exit-code` | Empty Neon DB (`himss_g0_empty`) | **`0`** | `No difference detected.` *(Important CI insight: `migrate diff` compares Prisma schema models/indexes only and does **not** detect dropped raw-SQL partial unique indexes, CHECK constraints, or triggers — explicit SQL/DB checks remain necessary.)* |
| `npx tsx prisma/seed.ts` | Clean `himss_g0_empty` DB | **`0`** | `Seed completed successfully` (`users=4, doctors=4, wards=3, beds=10, patients=4, appointments=2, admissions=1, bills=1`). |
| `npx tsx scripts/check-invariants.ts` | Seeded `himss_g0_empty` DB | **`0`** | `INVARIANTS OK: 1 occupied bed(s) == 1 active admission(s); 1 bill(s) verified cleanly.` |
| `npm audit --omit=dev --json` | Local lockfile (network) | **`1`** | `0 critical`, **`4 high`** transitive advisories in `prisma@6.19.3 -> @prisma/config` (`deepmerge-ts <8.0.0`, `effect <=3.22.0`; `node_modules/prisma` has `devOptional: true` in `package-lock.json`). |
| `npm ci` (destructive clean reinstall) | Local Windows workspace | **Not Run** | Skipped deleting active `node_modules/` to preserve IDE file handles (`query_engine-windows.dll.node`) and avoid unnecessary offline sandbox churn; lockfile/installed versions verified directly in Section 1. |

---

## 4. Independent Forensic Cross-Verification Matrix (`H-01` – `H-17` + Extra Findings)

This matrix independently validates every claim from the external static assessment (`H-01`–`H-17`), incorporates live `audit-staging` empirical probes (`task-2607` on `http://127.0.0.1:3199`), and documents newly discovered findings ready for `G1`–`G4` remediation.

| ID | External Assessment Claim | Independent Forensic Disposition | Source / Empirical Evidence & Target Fix Phase |
| :--- | :--- | :--- | :--- |
| **`H-01`** | Duplicate patient registration race (`P1`) | **CONFIRMED & REPRODUCED (`audit-staging`)** | `createPatient` (`patient-service.ts:105-148`) runs un-locked `findMany` + JS phone match; parallel `POST /api/patients` returned `201+201` (`HIMS-2026-00015`, `00016`). Needs duplicate dry-run + composite canonical `(nameNorm, phoneNorm)` unique index (keeping shared family phone support across distinct names). **-> G1** |
| **`H-02`** | Consultation lock is a check, not a transition (`P1`) | **PARTIALLY CONFIRMED (Nuanced)** | `saveConsultation` (`consultation-service.ts:42-112`) lacks `FOR UPDATE` on `Appointment` & CAS transition. *Nuance:* every save sets `status="COMPLETED"` in the same TX so there is no normal-flow multi-save `update` draft race; concurrent initial `POST` hits `Consultation.appointmentId @unique` (`409 UNIQUE_CONSTRAINT` observed on `audit-staging`), and `ADMIN` can submit under physician's `doctorId` (`GM-03`). Add `FOR UPDATE`, CAS (`CONSULTATION_LOCKED`), & explicit authorship rules. **-> G1** |
| **`H-03`** | Integration tests mock Prisma; CI lacks real DB (`P0`/`P1`) | **CONFIRMED** | `.github/workflows/ci.yml` runs zero Postgres container or migrations; `tests/integration/*.test.ts` use mocked `prismaMock`/`txMock`. Needs Postgres service, `migrate deploy`, unmocked concurrency/constraint/trigger tests separated from unit mocks. **-> G1 / G3** |
| **`H-04`** | Clinical `discharge` redaction leaks to `RECEPTION` (`P2`) | **CONFIRMED (Expanded to 5 Paths)** | `RECEPTION` receives unredacted `discharge` (`diagnosis`, `summary`, `advice`, `followUp`) across **5 endpoints**: `listAdmissions` (`ward-admission-service.ts:194`), `getAdmissionById` (`L240-245`), `getBillById` (`billing-service.ts:151`), `listDischarges` (`discharge-service.ts:27-69`), and `getPatientProfile` (`patient-service.ts:191,253-274`). Plus `getAppointmentById` returns `patient: true`. Needs centralized role projections + denylist suite. **-> G2** |
| **`H-05`** | Login throttle non-atomic & NAT lockout (`P2`) | **CONFIRMED (With Status Nuance)** | `incrementBucket` (`rate-limit.ts:61-94`) loses concurrent increments (live staging `10` burst recorded `5`), trusts spoofable `X-Forwarded-For` (`10×401, 0×429`), and `clearLoginFailures` (`L115`) never resets `ipKey`, locking all shared-NAT staff logins after `20` typos! *(Nuance: concurrent `P2002` maps to `409 UNIQUE_CONSTRAINT` via `api-response.ts:66`, not `500`.)* Also `login/route.ts:58-66` logs `LOGIN_FAILED` with targeted victim's `actorUserId`. **-> G2** |
| **`H-06`** | Unbounded lists & truncated audit/consult logs (`P2`) | **CONFIRMED** | `listAppointments`, `listUsers`, `listDoctors`, `listWardsWithBeds`, `getPatientProfile` lack `take` caps; `listAuditLogs` & `listConsultations` hardcode `take: 100` with no `page`. **-> G4** |
| **`H-07`** | Missing indexes on hot predicates (`P2`) | **CONFIRMED + `EXPLAIN` MEASURED** | `dashboard-service.ts:49-53` (`balancePaise > 0`) & `listDischarges` (`dischargeAt`) unindexed; Neon `EXPLAIN ANALYZE` proved `Seq Scan` + `Sort` on `Patient ILIKE '%q%'`, `AuditLog(createdAt)`, `Bill(createdAt)`, `Admission(admissionAt)`, `Payment(paidAt)`. Prioritize seeded benchmark + `EXPLAIN`. **-> G4** |
| **`H-08`** | Lock-order inversion in `createAdmission` (`P2`) | **DISPROVED AS DEADLOCK BUG (Doc Hygiene)** | `createAdmission` (`ward-admission-service.ts:315-392`) uses `FOR UPDATE NOWAIT` (never waits -> Wait-For cycles impossible) then `INSERT`s a new `Bill` row (`BillCounter` upsert only). Document counter vs row lock boundaries cleanly without inventing risk. **-> G1 Docs** |
| **`H-09`** | `ROLE_PERMISSIONS` is dead code (`P3`) | **CONFIRMED** | `hasPermission`/`assertPermission` (`rbac.ts:94-131`) have zero runtime callers outside unit tests; wire routes cleanly or consolidate with `requireRole`. **-> G2/G4** |
| **`H-10`** | Delete item hits CHECK surfacing generic `422` (`P3`) | **DISPROVED (`unread-dependent` error)** | `deleteBillItem` -> `recalculateBillInTx` -> `calculateBillTotals` (`money.ts:56-61`) throws explicit **`422 DISCOUNT_EXCEEDS_SUBTOTAL`** before SQL `CHECK` ever fires (`422` code handled cleanly). **-> Closed / Optional UX message polish** |
| **`H-11`** | Zero-admin concurrent demotion/deactivation race (`P3`) | **CONFIRMED** | `updateUser` (`user-service.ts:95-119`) checks `id === actorUserId` only; concurrent self-safe demotions/deactivations by two Admins can leave `0` active Admins. Lock active admin set / enforce count >= 1 inside TX. **-> G2** |
| **`H-12`** | Proxy ignores `sessionVersion`/`active`; `LoginAttempt` GC missing | **CONFIRMED + REDIRECT LOOP DISCOVERED** | `proxy.ts:87-89` bounces `/login -> /dashboard` on valid JWT signature while `DashboardLayout` (`layout.tsx:12-15`) checks DB `sessionVersion`/`active` and redirects `/dashboard -> /login` -> **infinite `307` redirect loop** for revoked/deactivated browser cookies! **-> G2** |
| **`H-13`** | `isSameOrigin` falls through to `true` (`P3`) | **CONFIRMED** | Intentional under `SameSite=Lax` for non-browser REST callers (`proxy.ts:53`); explicitly documented in README. **-> Docs synced** |
| **`H-14`** | HSTS absent in `next.config.ts` (`P2`) | **CONFIRMED (Live Edge Verified)** | `next.config.ts` omits `Strict-Transport-Security`, though live `curl -sI https://himss-portal.vercel.app/login` confirms Vercel edge emits `max-age=63072000; includeSubDomains; preload`. Explicit header in `next.config.ts` protects self-hosted Docker/Node too. **-> G2** |
| **`H-15`–`H-17`** | Stale `verify:e2e`, secondary doc drift, CSP `'unsafe-inline'` | **CONFIRMED** | `verify:e2e` hasn't re-run post-Stage D; `docs/security.md`/`docs/database.md` lag Stage D; CSP `'script-src'` allows `'unsafe-inline'` for Next.js compatibility. **-> G2 / G5** |
| **`GM-04a`** *(Extra)* | `INT4` arithmetic overflow (`500 INTERNAL_ERROR`) | **CONFIRMED & REPRODUCED (`audit-staging`)** | `billItemInputSchema` allows `1000 × 100000000 = 100B > INT4 max` (`2.147B`), returning HTTP `500 INTERNAL_ERROR` (`task-2607`). Enforce line/subtotal `INT4` bounds in Zod (`400`). **-> G1/G2** |
| **`GM-04b`** *(Extra)* | Concurrent double-bed admission same patient `error.code` | **DISPROVED (`audit-staging`)** | Parallel `POST /api/admissions` on `GW-101` + `ICU-01` for 1 patient returned `[201, 409 PATIENT_ALREADY_ADMITTED]` cleanly. **-> Closed** |

---

## 5. Additional Investigation Areas Tracked for G1–G5
- **Public Demo Security:** `admin@hims.demo` (`ADMIN`) password is published on `/login` & docs against a mutable public demo DB (`disposable auto-reset vs read-only / non-admin demo` recommendation flagged for owner decision).
- **Idempotency & Retries:** Client/network retries on `POST /api/bills/[id]/payments`, `POST /api/patients`, `POST /api/admissions` lack idempotency keys (`partial indexes` stop duplicate admissions/slots, whereas duplicate sequential payments within balance remain possible).
- **Operational & Accessibility Gaps:** Zero Chrome `375/768/1280px` runtime WCAG DOM/contrast runs executed yet (`127.0.0.1:9222` offline); `console.error` only telemetry (`GET /api/auth/me` extra client roundtrips across `6` pages).

---

## 6. Recommended Next Gate (`G1` Execution Plan)

Phase Zero & Phase One (`G0`) are complete with clean reproducible evidence and untouched working tree (`0cae410` + `M README.md`). Pending explicit authorization to begin **`G1` (Concurrency & Identity)**:
1. **`H-01` Patient Identity:** Run read-only duplicate detection across staging/prod snapshots, define policy `(canonicalName, canonicalPhone)` preserving shared family phones across different names, implement normalized unique index / advisory lock + dry-run cleanup check, write unmocked Postgres concurrency race test (`reproduce red -> fix -> green`).
2. **`H-02` Consultation Locking:** Add `lockAppointmentForUpdate` (`FOR UPDATE`) + conditional CAS (`status <> 'COMPLETED'`) + decide & enforce `ADMIN` vs `DOCTOR` authorship + unmocked Postgres concurrency race test.
3. **`H-08` & `H-03` Foundation:** Stand up genuine local/CI PostgreSQL harness for unmocked integration & concurrency proofs + clarify global lock order in `db-locks.ts`.
