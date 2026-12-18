# Engineering Decision Journal (`decisions.md`)

A chronological log of real architectural and operational decisions made while designing, implementing, verifying, and deploying **HIMSS Portal**, structured around **What**, **Why**, **How**, **When**, **For**, and **Trade-offs**.

---

## ADR-001: Modular Monolith with Next.js App Router + TypeScript
- **When:** Phase 1 (Architecture & Foundation)
- **What:** Build a single Next.js 16 (App Router) + TypeScript application separating HTTP route adapters (`src/app/api/*`), client views (`src/app/(dashboard)/*`), pure domain libraries (`src/lib/*`), Zod validators (`src/validators/*`), and transactional domain services (`src/services/*`).
- **Why:** Splitting React UI and an Express microservice across separate origins introduces cookie/CORS complexity, duplicate validation schemas, and cross-service network hops during tightly coupled clinical transactions.
- **How:** Next.js Route Handlers handle `requireAuth`/`requireRole`, Zod parsing, and `AppError` -> HTTP status mapping; `src/services/*` owns all business logic and Prisma transactions.
- **For:** End-to-end type safety, zero CORS drift on `HttpOnly` cookies, and atomic single-database workflows.
- **Trade-offs:** Tighter deploy coupling between UI and API on Vercel; straightforward to split out high-load workers later if needed because `src/services/*` has zero HTTP dependencies.

---

## ADR-002: PostgreSQL Partial Unique Indexes + Compare-and-Set Bed Locking
- **When:** Phase 2 (Database Design & Concurrency Hardening)
- **What:** Enforce active appointment-slot uniqueness, active patient admission uniqueness, and bed mutual exclusion at **both** the application transaction layer and the PostgreSQL index layer (`prisma/migrations/20261215000000_init/migration.sql`).
- **Why:** Application-only `findFirst` checks remain vulnerable to TOCTOU (time-of-check to time-of-use) race conditions under concurrent API requests.
- **How:**
  1. Added 3 PostgreSQL partial unique indexes directly in SQL migrations:
     - `uniq_doctor_active_appointment_slot` (`"doctorId", "scheduledAt" WHERE "status" <> 'CANCELLED'`)
     - `uniq_active_admission_bed` (`"bedId" WHERE "status" = 'ADMITTED'`)
     - `uniq_active_admission_patient` (`"patientId" WHERE "status" = 'ADMITTED'`)
  2. Implemented compare-and-set bed reservation inside `createAdmission`: `tx.bed.updateMany({ where: { id, status: "AVAILABLE" }, data: { status: "OCCUPIED" } })` checking `locked.count === 1`.
- **For:** Mathematical guarantee against double-booked doctors and dual-allocated beds under concurrent requests.

---

## ADR-003: Integer Paise Arithmetic & Single-Source Bill Recalculation
- **When:** Phase 2–3 (Billing Engine)
- **What:** Store all monetary fields as integer paise (`100 paise = ₹1.00`) and tax rates in basis points (`500 bps = 5.00%`), recomputing every `Bill` summary inside `recalculateBillInTx`.
- **Why:** IEEE-754 floating-point numbers (`0.1 + 0.2 !== 0.3`) cause subtle rounding drift across itemized charges, discounts, tax, and partial payments.
- **How:** Pure functions `computeLineTotalPaise` and `calculateBillTotals` in `src/lib/money.ts` validate integer invariants (`subtotal - discount >= 0`, `amountPaid <= grandTotal`) and feed atomic writes in `src/services/billing-service.ts` plus `scripts/check-invariants.ts`.
- **For:** Audit-grade financial precision verified by unit tests and database invariant checks.

---

## ADR-004: Role Set (`ADMIN`, `RECEPTION`, `DOCTOR`) & Clinical Privacy Redaction
- **When:** Phase 2 & Batch 1 Security Hardening
- **What:** Centralize capabilities in `ROLE_PERMISSIONS` (`src/lib/rbac.ts`), enforce `requireRole()` in every API route, and redact clinical consultation payloads when `RECEPTION` views a patient profile or appointment.
- **Why:** Front-desk staff need to know *whether* an OPD consultation happened for coordination and billing without exposing clinical symptoms, diagnosis notes, or prescriptions; conversely, hiding UI sidebar links alone never secures REST APIs.
- **How:** `getPatientProfile`, `listAppointments`, and `getAppointmentById` map `consultation` to `{ id, createdAt, redacted: true }` for `RECEPTION`, while `ADMIN` and authoring `DOCTOR` receive full clinical content. `ADMIN` holds sole permission for user management, bed maintenance status changes (`PATCH /api/beds/[id]`), and audited dues overrides.
- **For:** Least-privilege access control validated via Vitest integration tests and live E2E runs.

---

## ADR-005: Audited Admin Override Gate on Patient Discharge
- **When:** Phase 3 (Discharge Workflow)
- **What:** Block inpatient discharge (`409 OUTSTANDING_DUES_BLOCKED`) whenever `balancePaise > 0`, permitting bypass **only** for `ADMIN` with an explicit flag (`allowPendingDuesOverride: true`) and a mandatory >=10-character `overrideReason`, executing `Discharge.create`, `Admission -> DISCHARGED`, `Bed -> AVAILABLE`, and `AuditLog.create` atomically.
- **Why:** Operational edge cases (e.g., corporate TPA guarantees) occasionally require releasing a bed before ledger clearance, but unrestricted bypasses create revenue leakage and zero accountability.
- **How:** Transactional check + `AuditLog` (`DISCHARGE_DUES_OVERRIDE`) in `src/services/discharge-service.ts`.

---

## ADR-006: Cloud PostgreSQL Transaction Timeout Tuning (`withTransaction`)
- **When:** Phase 4 (Neon Cloud Integration Discovery)
- **What:** Wrap interactive `$transaction` calls in `withTransaction` (`src/lib/prisma.ts`) configured with `{ maxWait: 10000, timeout: 20000 }` and move read-only existence checks (`patient`/`doctor` lookups) outside the transaction where safe.
- **Why:** Live E2E testing against cloud **Neon PostgreSQL (`aws-us-east-1`)** from local/serverless clients tripped Prisma's default `5000 ms` interactive transaction ceiling (`5302 ms` observed during multi-roundtrip `createAdmission` calls).
- **How:** Standardized `withTransaction` across all transactional services (`user`, `patient`, `consultation`, `ward-admission`, `billing`, `discharge`).
- **For:** Zero spurious transaction timeouts over WAN / serverless cold starts while preserving lock contention limits.

---

## ADR-007: Explicit `Asia/Kolkata` (IST) Temporal Determinism
- **When:** Batch 1 Post-Deploy Hardening
- **What:** Replace server-local `new Date().getFullYear()` and local-midnight range math with explicit `Asia/Kolkata` helpers (`src/lib/ist.ts`) and `timeZone: "Asia/Kolkata"` formatting (`src/lib/format.ts`).
- **Why:** Cloud Node runtimes (Vercel) run in **UTC**; between `00:00` and `05:30 IST`, `new Date().getHours()` / local midnight ranges shift "Today's Appointments" and Jan 1st UHID/Bill year rollovers by 1 calendar day.
- **How:** Store timestamps in UTC, compute day ranges (`+05:30`) and calendar years via `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" })`, and verify boundary behavior with UTC-midnight unit tests (`tests/unit/rbac-ist.test.ts`).

---

## ADR-008: Auto-Bill on Admission + Sample Rate Constants (Avoiding Migration Churn)
- **When:** Batch 2 Workflow Optimization
- **What:** Auto-create an admission's primary `Bill` (`DEFAULT_TAX_RATE_BPS`, default `500` bps = 5%) inside `createAdmission()`, and store quick-pick hospital tariffs in typed TypeScript constants (`src/lib/rates.ts`) rather than adding a new database `ChargeCatalog` table mid-cycle.
- **Why:** Creating an admission without an initial bill previously left `/discharges` blocked with `"no final bill has been created"` if Reception skipped an extra screen; meanwhile adding an admin CRUD table for static sample tariffs adds migration risk without improving core workflow correctness.
- **How:** Extracted `createBillInTx` (`src/services/billing-service.ts`), invoked it inside `createAdmission()`, and paired it with a 1-click **Pre-fill Bed Stay (`days x rate`)** calculator and **Quick-pick rate** selector on `/billing/[id]`.

---

## ADR-009: Build & Toolchain Determinism (`npm` + `next build --webpack`)
- **When:** Environment Audit & Sandbox Verification
- **What:** Standardize on `npm` (`package-lock.json`) and add `"build:webpack": "prisma generate && next build --webpack"` alongside default `"build"`.
- **Why:** On Windows restricted sandboxes, `pnpm` failed on global config permissions and `next build` (Turbopack) failed creating NTFS symlinks/junctions (`os error 5`), whereas Linux/Vercel builds run standard `next build` cleanly and local Windows verification succeeds cleanly with `--webpack`.
- **How:** Kept `build` intact for Vercel and added `build:webpack` for reproducible local production build verification.

## ADR-018: Three-Role PostgreSQL Privilege Separation (`hims_app` / `hims_audit_reader` / `neondb_owner`)
- **Decision:** Separate PostgreSQL access into three distinct identities (`neondb_owner` for schema migrations & staging resets only, `hims_app` for runtime queries, and `hims_audit_reader` for read-only `"AuditLog"` verification/export), strip all `PUBLIC` & Neon default grants in [`privilege-separation.sql`](../prisma/sql/privilege-separation.sql), and harden `prevent_audit_log_mutation()` to enforce `pg_has_role(current_user, table_owner_oid, 'MEMBER')` before allowing `hims.allow_audit_purge = 'on'`.
- **Why:** Connecting Next.js runtime as `neondb_owner` previously allowed a compromised runtime credential to disable `trg_audit_log_immutable`, drop tables, or invoke `SET LOCAL hims.allow_audit_purge = 'on'`. Meanwhile, Neon's built-in `read_write` / `read_only` roles still granted blanket `DELETE` on `AuditLog` / `Payment` and blanket `SELECT` across clinical PII tables.
- **How:** Deployed additive migration `20261217040000_privilege_separation_audit_guard` + [`apply-privilege-separation.ts`](../scripts/apply-privilege-separation.ts) + [`verify-privileges.ts`](../scripts/verify-privileges.ts) onto `audit-staging` and CI `postgres:18`, leaving production cutover explicitly gated behind Stage 4 approval.
- **Trade-off:** Schema migrations and `db:reset-demo` must use `MIGRATION_DATABASE_URL` (direct owner endpoint), whereas application runtime uses `-pooler` `?pgbouncer=true` under `hims_app`. Postgres privilege separation alone cannot protect against a compromised database owner; out-of-database tamper-evident audit exports belong to Milestone 03.

## ADR-019: Offline `Ed25519` Signed SHA-256 Hash-Chained Audit Exports
- **Decision:** Implement deterministic JSONL audit exports chained by SHA-256 (`(createdAt ASC, id ASC)`, sorted canonical keys, explicit `null` handling, genesis `0{64}` or incremental checkpoint anchor) and signed outside Neon via `Ed25519` (or `HMAC-SHA256`), verified offline without database connectivity ([`audit-export.ts`](../src/lib/audit-export.ts), [`export-audit-logs.ts`](../scripts/export-audit-logs.ts), [`verify-audit-export.ts`](../scripts/verify-audit-export.ts)).
- **Why:** In-database triggers (`trg_audit_log_immutable`) and SHA-256 chains alone cannot detect an attacker holding `neondb_owner` who alters `"AuditLog"` rows and recomputes every downstream hash. External asymmetric signing (`Ed25519`) keeps the signing private key outside PostgreSQL and lets auditors verify bundles using only the public key.
- **Trade-off:** Offline verification proves export integrity cleanly against the external public key & retained checkpoints, while full WORM immutability against simultaneous DB-owner + signing-key + archive deletion assumes off-site immutable storage retention.

## ADR-020: Prisma-Free Proxy Session Verification & Selective Vercel Build Skipping
- **Decision:** Separate stateless HMAC/HS256 JWT helpers (`SESSION_COOKIE_NAME`, `signSessionToken`, `verifySessionToken`, `getJwtSecretKey`) into [`session-token.ts`](../src/lib/session-token.ts) with zero `@prisma/client` or `./prisma` imports, point [`src/proxy.ts`](../src/proxy.ts) at `@/lib/session-token` (while re-exporting all symbols from [`auth.ts`](../src/lib/auth.ts)), enforce isolation in [`middleware-trace-safety.test.ts`](../tests/unit/middleware-trace-safety.test.ts), and pair with [`vercel-ignore-build.sh`](../scripts/vercel-ignore-build.sh) (`VERCEL_GIT_PREVIOUS_SHA` diffing runtime inputs cleanly while honoring manual redeploys).
- **Why:** Importing `@/lib/auth` inside `src/proxy.ts` dragged the native Prisma Query Engine into `_middleware` (`21.83 MB` local trace / `32.25 MB × 8` global POP regions = `258 MB` out of `323.12 MB` per Vercel deployment), causing `himss-portal` deployments alone to consume `~75%+` of the `10 GB` Hobby Function Storage allowance while docs-only pushes rebuilt full bundles unnecessarily.
- **How:** Removing Prisma from the proxy import graph reduced local `.next/server/middleware.js.nft.json` from `21.83 MB` (`112` files) to `0.51 MB` (`96` files, zero Prisma artifacts), leaving runtime database auth checks untouched inside SSR layouts (`getCurrentUser()`) and API route handlers (`requirePermission()`).
- **Trade-off:** Next.js App Router pages (`index`) and `/api/*` handlers still retain Prisma's `iad1` query-engine lambdas; eliminating that remaining `~65 MB` per deploy would require switching away from Prisma 6's native binary engine (out of scope for a zero-behavior-change optimization).

## ADR-021: Lock-Free PostgreSQL Sequences (`uhid_seq` / `bill_seq`) Replacing Row-Locked Counter Tables
- **Decision:** Replace synchronous `UhidCounter` / `BillCounter` `UPSERT` increments inside [`patient-service.ts`](../src/services/patient-service.ts) and [`billing-service.ts`](../src/services/billing-service.ts) with native lock-free PostgreSQL sequence allocation (`SELECT nextval('"uhid_seq"')` / `nextval('"bill_seq"')` in [`uhid.ts`](../src/lib/uhid.ts)) provisioned via additive migration [`20261218000000_sequence_lock_free_counters`](../prisma/migrations/20261218000000_sequence_lock_free_counters/migration.sql), while granting `hims_app` strictly `USAGE, SELECT` (no `UPDATE` / `setval` rewind) in [`privilege-separation.sql`](../prisma/sql/privilege-separation.sql) and retaining legacy `UhidCounter` / `BillCounter` tables for schema compatibility.
- **Why:** Milestone 04 Performance Laboratory profiling proved that holding an uncommitted `UPDATE` lock on a single `UhidCounter(year)` row inside patient creation caused lock wait queuing to climb (`16 -> 30 -> 31` waiting locks) and pushed `50`-VU `p99` latency to `1,195.14ms`.
- **How:** Synchronized `"uhid_seq"` and `"bill_seq"` above all historical `Patient`, `Bill`, and counter rows during migration, enforced `USAGE`-only sequence grants in [`verify-privileges.ts`](../scripts/verify-privileges.ts) and [`privilege-separation.pg.test.ts`](../tests/pg/privilege-separation.pg.test.ts), and re-ran the full Performance Lab (`peakWaitingLocks`: `16 -> 1` at `25` VUs, `30 -> 3` at `50` VUs; `50`-VU `p99`: `1,195.14ms -> 264.64ms`).
- **Trade-off:** Rolled-back patient registrations or failed bill transactions leave intentional harmless gaps in `HIMS-YYYY-NNNNN` / `BILL-YYYY-NNNNN` numbers (standard trade-off for lock-free monotonic database sequences), and sequence values continue monotonically across IST calendar years rather than resetting to `00001`.

## ADR-022: Rust-Free Prisma `7.10.1` Driver-Adapter Migration (`@prisma/adapter-pg` + `pg`)
- **Decision:** Upgrade cleanly from Prisma `6.19.3` to `prisma@7.10.1` / `@prisma/client@7.10.1` / `@prisma/adapter-pg@7.10.1` / `pg@8.23.1`, centralize CLI/migration configuration in [`prisma.config.ts`](../prisma.config.ts), switch [`schema.prisma`](../prisma/schema.prisma) to `provider = "prisma-client"` (`moduleFormat = "cjs"`, `output = "../src/generated/prisma"`), and route runtime + CLI/test clients through [`createPgPrismaClient`](../src/lib/prisma-factory.ts).
- **Why:** Resolving `deepmerge-ts` (`GHSA-ggr8-5vv4-36mx`) while eliminating Prisma 6's ~32 MB native Rust query-engine `.node` binaries from Next.js/Vercel SSR & API route traces cuts deployment storage significantly without abandoning Prisma's generated type safety.
- **How (Empirical Fixes from `audit-staging` PG Verification):** Running all `40` real-PostgreSQL tests (`npm run test:pg`) against Neon `-pooler` uncovered three driver-adapter semantic differences that mocked unit tests missed:
  1. Nullable raw SQL parameters in [`rate-limit.ts`](../src/lib/rate-limit.ts) triggered `SQLSTATE 42804` (`lockedUntil` `text` vs `timestamp`), resolved cleanly via explicit `::timestamp(3)` / `::integer` casts.
  2. Partial unique index violations (`23505` on `uniq_active_admission_patient`) report constraint metadata in `error.meta.driverAdapterError.cause.constraint.index` rather than `error.meta.target`; added [`extractP2002TargetString`](../src/lib/prisma-factory.ts) across [`ward-admission-service.ts`](../src/services/ward-admission-service.ts) and [`billing-service.ts`](../src/services/billing-service.ts).
  3. Replaced concurrent `Promise.all([tx...])` inside `withTransaction` in [`billing-service.ts`](../src/services/billing-service.ts) with sequential awaits (`pg@9` single-client safety), upgraded explicit `?sslmode=require` -> `sslmode=verify-full` in [`normalizePgConnectionString`](../src/lib/prisma-factory.ts) (preserving strict TLS verification without `pg-connection-string` deprecation warnings), set IPv4-first DNS preference (`dns.setDefaultResultOrder("ipv4first")`) to avoid dual-stack IPv6 SYN stalls on cloud Neon endpoints, and configured global `transactionOptions` (`maxWait: 15000`, `timeout: 25000`).
- **Trade-off:** Eliminates Rust engine binaries completely (`0` `.node` / `query_engine` files in `.next/server` traces) and reduces total audit advisories (`4 -> 3`, leaving strictly CLI-only `@prisma/config -> effect <=3.22.0`), while adding explicit `driverAdapterError` parsing helpers cleanly tested in [`prisma-factory.test.ts`](../tests/unit/prisma-factory.test.ts).

## ADR-023: UI-Triggered & Admin API Tamper-Evident Audit Snapshot Export
- **Decision:** Expose `GET /api/audit-logs/export` ([`route.ts`](../src/app/api/audit-logs/export/route.ts), `ADMIN`-only `audit:read`, `no-store`) and a Tamper-Evident Export Panel in [`/audit-logs`](../src/app/%28dashboard%29/audit-logs/page.tsx) backed by [`exportAuditLogsSnapshot`](../src/services/dashboard-service.ts) (`MAX_UI_AUDIT_EXPORT_LIMIT = 10000`) and browser WebCrypto SHA-256 chain verification.
- **Why:** Administrators need one-click downloadable `records.jsonl` + `manifest.json` (+ optional `public-key.pem`) bundles verifiable offline by `npm run audit:verify` without logging into a terminal, while preserving Milestone 03 key separation.
- **How:** When `AUDIT_SIGNING_PRIVATE_KEY_PEM` or `AUDIT_EXPORT_HMAC_KEY` is configured on a dedicated server, the runtime signs via `Ed25519` (deriving SPKI `publicKeyPem` via Node `createPublicKey` without ever exposing private keys) or `HMAC-SHA256`; otherwise it defaults transparently to `mode: "unsigned"` (`keyCustody.runtimeSigned: false`) so long-term external signing keys never need to sit inside Vercel runtime env vars, then logs `AUDIT_LOG_EXPORTED` after snapshot generation so downloaded `records.jsonl` + `manifest.json` match cleanly offline.
- **Trade-off:** UI snapshots cap at the oldest `10,000` records from genesis `0{64}` and flag `truncated: true` if exceeded, directing operators to incremental CLI checkpoints (`npm run audit:export -- --prev-manifest ...`) over `hims_audit_reader`.

## ADR-016: Legacy Prisma 6 Dependency Pin — **Status: Superseded by ADR-022**
- **Original Decision:** Temporarily deferred the `prisma` major upgrade during Gate 4 stabilization to avoid breaking CJS/runtime builds prior to driver-adapter verification.
- **Current Status:** **Superseded by `ADR-022`** (migrated cleanly to `prisma@7.10.1` + `@prisma/adapter-pg@7.10.1` + `prisma.config.ts`). Zero runtime `.node` engine binaries remain; `3` dev-only CLI `effect` advisories remain tracked outside application bundles.

## ADR-024: Batch 1 Correctness — Decoupled Audit Exports, `ON CONFLICT` Recovery, `NO_CHARGE` Gate & Per-Year `SECURITY DEFINER` Sequences
- **Decision:** Remediated five structural failure modes discovered under deep code & Postgres review:
  1. **Decoupled Audit Exports (`B1.1`):** Added `AuditLog.seq` (`BIGINT GENERATED ALWAYS AS IDENTITY`) and an append-only `AuditExport` metadata table (`SELECT, INSERT` for `hims_app`), removed self-mutating `AUDIT_LOG_EXPORTED` rows from `AuditLog`, introduced keyset cursor pagination (`default 2000`, `max 3000`, `BigInt`-safe `string | null` cursors, continuous chain checkpoints), and added explicit `level: "signed" | "hash-chain-only"` plus `--require-signature` in [`verify-audit-export.ts`](../scripts/verify-audit-export.ts).
  2. **`25P02`-Free In-TX Conflict Recovery (`B1.2`):** Replaced `try { create } catch (P2002)` recovery inside active PostgreSQL transactions in [`billing-service.ts`](../src/services/billing-service.ts) and [`ward-admission-service.ts`](../src/services/ward-admission-service.ts) with `INSERT ... ON CONFLICT DO NOTHING RETURNING "id"`, keeping the surrounding transaction un-aborted during replay or conflict diagnosis.
  3. **`NO_CHARGE` & Zero-Item Discharge Gate (`B1.3`):** Added `PaymentStatus.NO_CHARGE` in its own committed migration ([`20261218010000`](../prisma/migrations/20261218010000_payment_status_no_charge_enum/migration.sql)) before data backfill ([`20261218020000`](../prisma/migrations/20261218020000_batch1_correctness/migration.sql)) to avoid `SQLSTATE 55P04`, while [`discharge-service.ts`](../src/services/discharge-service.ts) rejects zero-item empty bills with `409 NO_BILL_ITEMS` unless an `ADMIN` supplies a `>=10`-char `overrideReason` (distinct from itemized 100%-discounted `NO_CHARGE` waivers, which discharge cleanly).
  4. **Paid-Bill Downward-Mutation Guard (`B1.4`):** [`recalculateBillInTx`](../src/services/billing-service.ts) rejects item deletions/reductions or discount decreases that drop `grandTotalPaise < amountPaidPaise` with `409 CREDIT_BALANCE_REQUIRES_REFUND` (naming exact INR shortfall to refund first).
  5. **Per-Year Lock-Free Sequences Without Runtime DDL Privileges (`B1.5`):** Pre-created `uhid_2026..2035_seq` & `bill_2026..2035_seq`, dropped obsolete `UhidCounter`/`BillCounter` and legacy single global sequences, and exposed `SECURITY DEFINER SET search_path = public, pg_temp` helpers `next_uhid_seq(int)` / `next_bill_seq(int)` (`GRANT EXECUTE` strictly to `hims_app`), enforcing the 5-digit `99,999` per-year cap cleanly in [`uhid.ts`](../src/lib/uhid.ts).
- **Trade-off:** Runtime Next.js export UI remains unsigned (`level: "hash-chain-only"`) unless an external signing key env var is mounted (preserving Milestone 03 key isolation), and `migrate deploy` remains an explicit owner step (`neondb_owner`) prior to pushing schema-coupled code to `main`.

## ADR-025: Security & Verification Hardening — Protocol-Gated `__Host-` Cookies, Cached `DOCTOR`-Only Join, Expiring Allowlist, Bare `ON CONFLICT` & CI Release Gate
- **Decision:**
  1. **Protocol-Gated `__Host-` Session Cookie:** Issue `__Host-hims_session` with `Secure; HttpOnly; SameSite=Lax; Path=/` (and zero `Domain` attribute) whenever a request is HTTPS (`x-forwarded-proto === "https"`, `https:` URL, or `COOKIE_SECURE=true`) via [`resolveSessionCookieConfig`](../src/lib/session-token.ts), falling back to `hims_session` on plain HTTP (LAN IPs / local HTTP scripts), reading both cookie names in [`readSessionCookieToken`](../src/lib/session-token.ts) across [`proxy.ts`](../src/proxy.ts), [`auth.ts`](../src/lib/auth.ts), and [`logout/route.ts`](../src/app/api/auth/logout/route.ts), and clearing both on sign-out.
  2. **Request-Memoized Auth & `DOCTOR`-Only Join:** Wrap `getCurrentUser()` database lookups in `React.cache()` inside [`auth.ts`](../src/lib/auth.ts), verify `user.role === payload.role`, and include `doctorProfile` strictly when `payload.role === "DOCTOR"` so non-doctor SSR/API traffic avoids an unnecessary `DoctorProfile` join.
  3. **Expiring Fail-Closed Dependency Allowlist:** Replace silent CI `continue-on-error` npm audit behavior with [`audit-allowlist.json`](../audit-allowlist.json) (`GHSA-7589-6fvf-x4pw` on `effect`, `expires: "2027-03-31"`) enforced by [`scripts/check-audit-allowlist.ts`](../scripts/check-audit-allowlist.ts) (`npm run audit:deps`), failing closed on critical vulnerabilities, unallowlisted high advisories, expired allowlist entries, or incomplete/offline audit JSON output.
  4. **Bare `ON CONFLICT DO NOTHING`, In-TX Payment Read, `90d` Horizon & CI Drift/Release Gate:** Switch `recordPaymentWithStatus` in [`billing-service.ts`](../src/services/billing-service.ts) to bare `ON CONFLICT DO NOTHING` (retaining [`extractP2002TargetString`](../src/lib/prisma-factory.ts) in `createBillInTx`), read `FULL_BILL_INCLUDE` via `relationJoins` inside `withTransaction` (keeping `fetchFullBill(prisma, ...)` strictly in `P2028` recovery so an 8-way burst holds peak `10` connections `< 16`), add `MAX_BOOKING_HORIZON_DAYS = 90` (`TOO_FAR_FUTURE_APPOINTMENT`), harden `tests/pg/` on single-fork direct endpoints (`max: 24`, fail-fast `connectionTimeoutMillis: 5000`, isolated `lockHolderPrisma` `max: 1`), add `fast-check` property tests incl. `NO_CHARGE`-with-payments ([`money-property.test.ts`](../tests/unit/money-property.test.ts)), and enforce an exhaustive `41`-handler HTTP RBAC matrix ([`authz-matrix.test.ts`](../tests/integration/authz-matrix.test.ts)).
  5. **Residuals R1–R8 & Cutover Ritual:** Reject isolated non-genesis audit bundles (`NON_GENESIS_PAGE_UNVERIFIED`) unless `--prev-manifest` / `verifyPageSet()` is used (catching purged mid-stream rows via boundary/count consistency), validate `AuditExport` cursors against `INT8` Zod (`400`), lower hard UI export cap to `3,000` (`~2.7 MB` safely inside Vercel's `4.5 MB` body limit), use `pg_class.reltuples` for non-truncated cursor tail estimates (`totalRecordsExact: false`), grant `hims_audit_reader` `SELECT` on `"AuditExport"` ([`20261218030000`](../prisma/migrations/20261218030000_audit_export_reader_grant/migration.sql)) + [`verify-audit-exports.ts`](../scripts/verify-audit-exports.ts) + `AuditExport` append-only check in `verify:pg-objects` & `privilege-separation.pg.test.ts` (`INSERT`/`UPDATE`/`DELETE` ACL assertions), emit `verificationCommand` metadata + `--allow-unsigned` docs, prove `5,000`-row `< 4 MB` pagination with guaranteed `finally` purge via [`verify-audit-scale.ts`](../scripts/verify-audit-scale.ts), enforce `>= 1` year per-year sequence headroom in `verify:pg-objects`, codify [`scripts/cutover.sh`](../scripts/cutover.sh), run 2x consecutive `test:pg` inside CI `postgres:18` `pg-verify`, and add nightly non-blocking `pg-staging`.
- **Why:** Fixes residual audit findings ("Traps 1–7" and "R1–R8") cleanly across localhost, LAN HTTP, Playwright/undici, Vercel HTTPS, and GitHub Actions without breaking HTTP local workflows, hiding pool exhaustion behind WAN timeouts, or running CI release gates against unstable WAN pooler links.
- **Trade-off:** HTTP localhost/LAN sessions cannot enforce `__Host-` prefix browser rules (`Secure` requires HTTPS/loopback), and automatic CI `release` migrations run cleanly as a no-op warning step unless `MIGRATION_DATABASE_URL` is populated in GitHub's `production` environment secrets.

## ADR-026: Increment 2 — `PaymentKind` Refunds, Atomic Pre-Verification Login Reservation, `SECURITY DEFINER` Hash-Chain Trigger & Browser E2E CI
- **Decision:** Introduce append-only `PaymentKind` (`PAYMENT` | `REFUND`) ledger rows paired with derived net-credit calculation (`derivePaymentCreditSummary`) and `ADMIN`-only `POST /api/bills/[id]/refunds` (preserving `kind` compatibility on `/payments`), switch `/api/auth/login` to upfront atomic SQL `reserveLoginAttempt` before user/password checks (`ipEmail -> email -> ip` fixed lock order), add database-enforced `AuditChainState` + `SECURITY DEFINER` `BEFORE INSERT` SHA-256 hash-chain sealing (`trg_audit_log_seal_chain`, assigning `NEW."seq"` inside the `AuditChainState FOR UPDATE` lock in `20261219020000` with forward-only `setval` sequence sync in `20261219030000` so concurrent `IDENTITY nextval()` calls never invert `seq` vs hash-chain order or rewind `AuditLog_seq_seq`) with zero `hims_app` table access and TS byte-parity verification (`verifyDbAuditChain`), and gate `release` in `.github/workflows/ci.yml` on a blocking Python Playwright `browser-verify` job running real Chromium against the built `hims_app` runtime.
- **Why:** Reversing overpaid/settled charges without `UPDATE`/`DELETE` on append-only `Payment` rows requires signed ledger compensation entries (`PaymentKind.REFUND`); checking passive failure counts prior to `bcrypt.compare` left concurrent brute-force timing windows; computing audit hashes exclusively during exports left unsealed rows until export time; and standalone local browser runs needed repeatable CI regression protection across responsive layouts, WCAG contrast/labels, keyboard modals, and Increment 2 UI workflows.
- **Alternatives Considered:** Mutable `Payment` reversals (`rejected` — breaks append-only financial auditability), Redis rate limiting (`rejected` — keeps single-PostgreSQL operational footprint via `LoginAttempt`), pgcrypto extension dependency (`rejected` — PG 18 core `pg_catalog.sha256` + UTF-8 `COLLATE "C"` `canonicalize_jsonb` works zero-extension across Neon & CI `postgres:18`), and Cypress/Node-only browser wrappers (`rejected` — Python Playwright matches CI and local `chrome.exe` portability without adding runtime JS packages).
- **Trade-off:** Legitimate single sign-in increments buckets upfront and clears them on success; `trg_audit_log_seal_chain` serializes concurrent `AuditLog` inserts cleanly behind the single `AuditChainState` row (`id=1`), which preserves strict linear hash ordering at minimal lock duration.

## ADR-027: Milestone 06 Stage B — Sprint 1 Security Hardening (Zero Schema Migration)
- **Decision:** Remediate nine confirmed adversarial findings cleanly with zero new database migrations:
  1. Require `>= 2` distinct active `login:ip_email:%:<email>` buckets in the rolling window before `login:email:<email>` locks globally (`MIN_DISTINCT_IPS_FOR_EMAIL_LOCK = 2`), preventing single-IP lockout DoS while preserving distributed credential-stuffing defense.
  2. Trust `x-vercel-forwarded-for` exclusively when `VERCEL=1` / `TRUST_PROXY_PLATFORM=vercel`, honor explicit `TRUSTED_IP_HEADER` opt-in outside Vercel, and drop blind `cf-connecting-ip` trust.
  3. Add DB-backed `enforceActorRateLimit` reusing `LoginAttempt` (`rl:<scope>:<actorId>`) on `GET /api/audit-logs/export` (`10 / 60s`) and `GET /api/reports/overview` (`30 / 60s`).
  4. Equalize missing/disabled user login latency with a precomputed cost-10 `DUMMY_PASSWORD_HASH`.
  5. Add `src/app/api/[...catchall]/route.ts` (`force-dynamic`) returning JSON `404 NOT_FOUND` with `API_SECURITY_HEADERS` across `GET/POST/PUT/PATCH/DELETE` (`31` route files, `47` handlers).
  6. Add `Strict-Transport-Security`, `Cross-Origin-Opener-Policy: same-origin`, and `Cross-Origin-Resource-Policy: same-origin` in `next.config.ts` (explicitly deferring CSP `'unsafe-inline'` nonce migration until Next.js 16 dynamic-rendering verification).
  7. Fail closed inside `exportAuditLogsSnapshot` by emitting `[DB_SECURITY_ALERT]` (`AUDIT_EXPORT_CHECKPOINT_FAILED`) and rethrowing if `prisma.auditExport.create` fails.
  8. Replace all `21` raw `request.json()` calls with streamed UTF-8 byte-capped `readJsonBody(request, maxBytes)` (`4 KB` auth login, `64 KB` clinical/billing routes -> `413 PAYLOAD_TOO_LARGE`).
  9. Reject non-integer `page`/`limit` query strings (`?page=abc`, `?limit=1.5`) with `ZodError` (`400 VALIDATION_ERROR`) inside `parseListPagination` while preserving numeric out-of-range clamping.
- **Why:** Closes real DoS, proxy-spoofing, timing-oracle, memory-exhaustion, fail-open checkpoint, and inconsistent-404 gaps surfaced by adversarial testing without introducing schema churn or Redis infrastructure.
- **Trade-off:** Reusing `LoginAttempt` adds one indexed PK upsert per export/report call (negligible at `10`–`30/min`); CSP `'unsafe-inline'` remains documented in [VERIFICATION.md](VERIFICATION.md) pending nonce-based dynamic SSR rollout.

## ADR-028: Per-Request Cryptographic CSP Nonces (`script-src` & `style-src`, Zero `'unsafe-inline'`)
- **Decision:** Move `Content-Security-Policy` generation from static `next.config.ts` into Prisma-free [`src/proxy.ts`](../src/proxy.ts) using Web Crypto (`crypto.getRandomValues`, 128-bit base64 nonce), issuing `script-src 'self' 'nonce-<n>' 'strict-dynamic'` and `style-src 'self' 'nonce-<n>'` on HTML responses (forwarding `x-nonce` and `Content-Security-Policy` on the request headers so Next.js 16 injects nonces onto framework hydration scripts), locking `/api/*` responses to `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`, and opting [`src/app/layout.tsx`](../src/app/layout.tsx) into `force-dynamic` + `await headers()` so `/_not-found` and every page receive fresh per-request nonces.
- **Why:** Eliminates `'unsafe-inline'` XSS script/style allowances completely without introducing Node `crypto` or Prisma imports into edge proxy traces; zero inline `style={{}}`, `<script>`, or `dangerouslySetInnerHTML` sinks exist in `src/`.
- **Verification:** Verified zero `securitypolicyviolation` DOM events and distinct rotating nonces in real Chromium (`tests/e2e/verify_browser_e2e.py`) across login, dashboard, clinical workflow, refund, and audit-export pages (`HIMS-2026-01355`), alongside unit assertions in `tests/integration/security-routes.test.ts`.
- **Trade-off:** Static HTML caching is disabled on `/_not-found` in exchange for per-request cryptographic nonces (all authenticated routes were already dynamically rendered); `upgrade-insecure-requests` is intentionally omitted so local/CI HTTP loopback testing works cleanly while HSTS enforces HTTPS in production.
