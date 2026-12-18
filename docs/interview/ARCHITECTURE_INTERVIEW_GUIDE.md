# HIMSS Portal — 50 Source-Backed Architecture & Engineering Interview Questions

**Purpose:** Technical walkthrough & deep-dive preparation backed directly by verified HIMSS source code, SQL migrations, real PostgreSQL concurrency/privilege tests, benchmark telemetry, and documented trade-offs.  
**Live Deployment:** `https://himss-portal.vercel.app` (running restricted role `hims_app`)  
**Key Specifications:** [`README.md`](../../README.md) · [`PAYMENT_IDEMPOTENCY.md`](../finance/PAYMENT_IDEMPOTENCY.md) · [`DATABASE_PRIVILEGE_SEPARATION.md`](../security/DATABASE_PRIVILEGE_SEPARATION.md) · [`AUDIT_EXPORT_VERIFICATION.md`](../security/AUDIT_EXPORT_VERIFICATION.md) · [`DISASTER_RECOVERY.md`](../operations/DISASTER_RECOVERY.md) · [`PERFORMANCE_LAB_REPORT.md`](../performance/PERFORMANCE_LAB_REPORT.md)

---

## Domain A — System Architecture, Next.js App Router & Request Lifecycle (`Q01–Q10`)

### Q01. Why did you choose a Next.js App Router modular monolith (`ADR-001`) instead of splitting React SPA + separate Node/Fastify API services?
**Source Proof:** [`src/app/api/**`](../../src/app/api), [`src/services/**`](../../src/services), [`docs/decisions.md`](../decisions.md)  
A single Next.js 16 deployment eliminates cross-origin cookie/CORS splitting, shares TypeScript + Zod contracts (`.strict()`) directly between React forms and route handlers, shares one `PrismaClient` pool per instance, and lets multi-step clinical/financial mutations run inside single PostgreSQL ACID transactions (`withTransaction`) without distributed Sagas. The trade-off is co-located compute scaling with Vercel serverless boundaries.

### Q02. Walk through a single HTTP write request end-to-end from browser edge to PostgreSQL commit.
**Source Proof:** `next.config.ts`, `src/proxy.ts`, `src/lib/auth.ts`, `src/validators/*`, `src/services/*`, `src/lib/api-response.ts`  
1. `next.config.ts` attaches baseline security headers (`frame-ancestors 'none'`, `XFO: DENY`, `nosniff`).
2. `src/proxy.ts` inspects mutating `/api/*` requests and blocks cross-origin CSRF (`Origin`, `Sec-Fetch-Site: cross-site`, mismatched `Referer`) with `403`.
3. Route handler delegates auth to `requireAuth()` / `requirePermission()`, validating JWT (`HS256`, `iss`, `aud`, `sessionVersion`) against DB `User.active` & `User.sessionVersion`.
4. Strict Zod schema (`.strict()`) validates payload and rejects unknown properties (`400`).
5. Service layer re-enforces `assertPermission(actor, ...)` and executes inside `withTransaction` using canonical lock ordering.
6. `api-response.ts` returns sanitized JSON with `Cache-Control: no-store`.

### Q03. Why did Stage D uncover a revoked-session redirect loop at `/login`, and how did `ADR-015` fix it?
**Source Proof:** [`README.md` (`ADR-015`)](../../README.md#L334)  
Edge `proxy.ts` originally checked JWT signatures cryptographically without DB state, redirecting valid-signature cookies from `/login -> /dashboard`, while server APIs hit PostgreSQL `User.sessionVersion`, rejected `401`, and redirected back to `/login`. Moving `/login` authenticated redirect to dynamic SSR (`getCurrentUser()`) plus explicit `POST /api/auth/logout` on client `401` eliminated the bounce loop.

### Q04. Why do you enforce `assertPermission(actor, permission)` inside `src/services/*` in addition to API route guards?
**Source Proof:** [`tests/unit/service-auth.test.ts`](../../tests/unit/service-auth.test.ts), [`tests/pg/e1-remediation.pg.test.ts`](../../tests/pg/e1-remediation.pg.test.ts)  
Relying solely on HTTP route handlers creates a structural trap: any Server Action, background job, or future route importing a domain service could bypass authorization if RBAC existed only at the route boundary. Centralizing `assertPermission()` in every exported service function guarantees direct service calls reject unauthorized or inactive actors with zero writes.

### Q05. Why did you keep `npm run build` for Vercel while adding `npm run build:webpack` locally (`ADR-009`)?
**Source Proof:** [`package.json`](../../package.json#L7-L8), [`docs/decisions.md`](../decisions.md#L82-L86)  
On Windows restricted environments, Next.js 16 default Turbopack builds fail symlink/junction creation (`os error 5`). Preserving `next build` keeps Vercel/Linux default optimization intact while `next build --webpack` lets local Windows CI/dev verify complete production builds (`45` routes) reproducibly.

### Q06. How does `DashboardAuthProvider` eliminate `/api/auth/me` polling storms?
**Source Proof:** [`src/components/DashboardAuthProvider.tsx`](../../src/components/DashboardAuthProvider.tsx), [`README.md` (`Sec 10`)](../../README.md#L295)  
Instead of every client dashboard shell or child page firing redundant `GET /api/auth/me` roundtrips on hydration/navigation, SSR resolves the verified `AuthenticatedUser` once per navigation and hydrates `DashboardAuthProvider` cleanly (`0` post-login `/api/auth/me` requests measured in Chrome).

### Q07. How do client-side searches prevent out-of-order response overwrites under fast typing?
**Source Proof:** [`src/lib/use-debounced-value.ts`](../../src/lib/use-debounced-value.ts), [`README.md` (`Sec 10`)](../../README.md#L295)  
Search inputs combine debouncing with `AbortController` signal propagation on `fetch`, aborting older slow requests cleanly before newer responses commit React state—preventing stale response flicker without surfacing abort noise as UI error alerts.

### Q08. Why are IST (`Asia/Kolkata`) date helpers mandatory instead of standard `new Date().setHours(0,0,0,0)` (`ADR-007`)?
**Source Proof:** [`src/lib/ist.ts`](../../src/lib/ist.ts), [`tests/unit/rbac-ist.test.ts`](../../tests/unit/rbac-ist.test.ts)  
Vercel/cloud Node servers run in `UTC`. Using server-local `Date` methods shifts daily dashboard KPI cutoffs (`00:00–05:30 IST` falls on yesterday in UTC) and mis-buckets Jan 1 `HIMS-YYYY` / `BILL-YYYY` UHID year boundaries. Explicit `Asia/Kolkata` (`UTC+05:30`) conversions keep hospital midnight deterministic regardless of hosting region.

### Q09. Why does `prisma migrate deploy` NOT run inside `npm run build` on Vercel?
**Source Proof:** [`package.json`](../../package.json#L7), [`DATABASE_PRIVILEGE_SEPARATION.md`](../security/DATABASE_PRIVILEGE_SEPARATION.md#L48-L62)  
Under privilege separation (`Milestone 02`), Vercel runtime connects strictly as `hims_app`, which has zero DDL permissions and zero access to `_prisma_migrations`. Running `prisma migrate deploy` cleanly in CI/operator release pipelines as `neondb_owner` *before* pushing/deploying schema-dependent commits prevents runtime DDL exposure and race conditions across multiple build instances.

### Q10. How did you prevent `handleApiError` from leaking SQL strings or credentials during database outages or privilege denials?
**Source Proof:** [`src/lib/api-response.ts`](../../src/lib/api-response.ts#L134-L165), [`tests/unit/api-response-alerts.test.ts`](../../tests/unit/api-response-alerts.test.ts)  
`handleApiError` classifies Prisma `42501` / trigger errors (`[DB_SECURITY_ALERT]`) and `P1001`/`P1002` outages (`[DB_CONNECTIVITY_ALERT]`) into structured JSON stdout/stderr alerts for log drains while returning a generic `500 INTERNAL_ERROR` JSON payload with zero table names, queries, or stack traces.

---

## Domain B — Database Modeling, Indexing & Performance Lab (`Q11–Q20`)

### Q11. Name the 3 partial unique indexes in PostgreSQL and why `Prisma @@unique` alone cannot replace them (`ADR-002`).
**Source Proof:** [`20261215000000_init/migration.sql`](../../prisma/migrations/20261215000000_init/migration.sql#L430-L441), [`scripts/verify-pg-objects.ts`](../../scripts/verify-pg-objects.ts)  
1. `uniq_doctor_active_appointment_slot` on `"Appointment"("doctorId", "scheduledAt") WHERE status <> 'CANCELLED'` — allows re-booking a cancelled slot while forbidding concurrent double-bookings.  
2. `uniq_active_admission_bed` on `"Admission"("bedId") WHERE status = 'ADMITTED'` — guarantees a bed can never have two concurrent inpatients even after historical `DISCHARGED` rows accumulate.  
3. `uniq_active_admission_patient` on `"Admission"("patientId") WHERE status = 'ADMITTED'` — enforces one active inpatient stay per patient at the database engine layer.  
Standard Prisma `@@unique` lacks `WHERE` predicates and would forbid future re-admissions or slot reuse after discharge/cancellation.

### Q12. Why did Gate 3 add `7` B-tree/partial indexes while explicitly *rejecting* `pg_trgm` GIN indexes (`ADR-014`)?
**Source Proof:** [`20261217020000_gate3_verified_query_indexes/migration.sql`](../../prisma/migrations/20261217020000_gate3_verified_query_indexes/migration.sql), [`README.md` (`Sec 10`)](../../README.md#L276-L295)  
Staging `EXPLAIN (ANALYZE, BUFFERS)` benchmarks on `5,000` synthetic patients showed PostgreSQL chose sequential scans cleanly over `pg_trgm` GIN due to small table width, while GIN increased `INSERT` latency and index storage overhead. Meanwhile, `7` targeted B-tree/partial indexes (`Patient_createdAt_idx`, `Appointment_scheduledAt_idx`, `idx_bill_open_balance`, etc.) measurably lowered ordered list/filter query costs. Decision rule: revisit `pg_trgm` once `"Patient"` exceeds `~50k` rows.

### Q13. Why does the test suite use both mocked Prisma unit tests AND unmocked PostgreSQL tests?
**Source Proof:** [`vitest.config.ts`](../../vitest.config.ts), [`vitest.pg.config.ts`](../../vitest.pg.config.ts), [`tests/pg/`](../../tests/pg)  
Mocked Prisma tests (`117` tests in Vitest) run fast offline (`~1.8s`) for validators, RBAC, middleware trace isolation, HTTP DTOs, canonical crypto, sequence parsing, driver-adapter URL/constraint helpers, and metrics math—**but mocks cannot execute SQL `CHECK` constraints, `FOR UPDATE NOWAIT`, partial unique indexes, triggers, or PostgreSQL `GRANT`/`REVOKE` enforcement**. Six unmocked `tests/pg/*.pg.test.ts` suites (`40` tests) run directly against real PostgreSQL 18 (`audit-staging` and CI service container) to prove database guarantees empirically.

### Q14. What concurrency and throughput bottlenecks did your Performance Laboratory uncover up to `150` VUs?
**Source Proof:** [`PERFORMANCE_LAB_REPORT.md`](../performance/PERFORMANCE_LAB_REPORT.md), [`scripts/perf-lab.ts`](../../scripts/perf-lab.ts)  
Across `24,759` baseline + `23,172` post-optimization mixed + contention requests on compiled local `next start` + PostgreSQL 18.6 (`max_connections = 100`):
- Throughput stabilized around **`400–515 RPS` (`0.00%` `5xx`)** with `pg_stat_activity` capping cleanly at **`37 / 100`** due to Prisma Client's per-process pool cap (`~2 * CPUs + 1`).
- In the baseline run, `peakWaitingLocks` climbed to **`30–31`** primarily from `20%` concurrent `POST /api/patients` updating the single `UhidCounter(year=2026)` row inside transactions. After migrating to `uhid_seq` / `bill_seq` (`ADR-021`), lock waits dropped **`90%+`** (`16 -> 1` at `25` VUs, `30 -> 3` at `50` VUs) and `50`-VU `p99` latency fell **`4.52×`** (`1,195.14ms -> 264.64ms`).

### Q15. How did you eliminate the `UhidCounter` lock-wait bottleneck without losing sequential UHID integrity (`ADR-021`)?
**Source Proof:** [`src/lib/uhid.ts`](../../src/lib/uhid.ts), [`20261218000000_sequence_lock_free_counters/migration.sql`](../../prisma/migrations/20261218000000_sequence_lock_free_counters/migration.sql), [`PERFORMANCE_LAB_REPORT.md` (`Sec 2`)](../performance/PERFORMANCE_LAB_REPORT.md)  
Replaced the single-row `tx.uhidCounter.upsert` / `tx.billCounter.upsert` (`UPDATE` row lock held until `COMMIT`) with native PostgreSQL sequences (`SELECT nextval('"uhid_seq"')` / `nextval('"bill_seq"')`), initialized cleanly above all existing `Patient`/`Bill`/counter rows and granted to `hims_app` strictly with `USAGE, SELECT` (no `UPDATE` / `setval` rewind). This accepts harmless gaps on rolled-back registrations while eliminating cross-patient registration lock queues completely.

### Q16. Why do all list endpoints enforce bounded pagination (`limit <= 100`)?
**Source Proof:** [`src/validators/common.ts`](../../src/validators/common.ts#L3-L39), [`tests/unit/gate3-dto-pagination.test.ts`](../../tests/unit/gate3-dto-pagination.test.ts), [`tests/pg/gate3-dto-pagination.pg.test.ts`](../../tests/pg/gate3-dto-pagination.pg.test.ts)  
Unbounded `findMany()` queries allow a single `GET /api/patients` or `/api/audit-logs` request to serialize megabytes of JSON and exhaust serverless lambda memory/bandwidth as records scale. Clamping via `paginationQuerySchema` / `normalizePagination(..., 100)` guarantees bounded `O(limit)` memory per request.

### Q17. Why did `npm run verify:pg-objects` get added as a CI blocking gate (`pg-verify`)?
**Source Proof:** [`scripts/verify-pg-objects.ts`](../../scripts/verify-pg-objects.ts), [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)  
Prisma `schema.prisma` does not natively express partial unique indexes (`WHERE ...`), custom SQL `CHECK` constraints, PL/pgSQL triggers (`trg_audit_log_immutable`), or `pg_has_role` trigger guards. If a future developer accidentally ran `prisma db push` or reset migrations cleanly from `schema.prisma` alone, every non-Prisma SQL invariant would silently disappear. `verify:pg-objects` inspects PostgreSQL system catalogs directly on every CI build to fail immediately on drift.

### Q18. Why does `tests/pg/payment-idempotency.pg.test.ts` use `runWithBarrier` instead of sequential `Promise.all`?
**Source Proof:** [`tests/pg/pg-test-helper.ts`](../../tests/pg/pg-test-helper.ts), [`tests/pg/payment-idempotency.pg.test.ts`](../../tests/pg/payment-idempotency.pg.test.ts#L169-L204)  
Without a synchronization barrier (`Promise.all` waiting for all async closures to arm simultaneously), faster initial queries over WAN often finish before later promises hit PostgreSQL, turning a race test into accidental sequential execution. `runWithBarrier` forces maximal lock/unique-constraint collision inside the database engine.

### Q19. Why can't you simply extrapolate local `391 RPS` to `"supports 10,000 concurrent users"`?
**Source Proof:** [`PERFORMANCE_LAB_REPORT.md` (`Sec 5`)](../performance/PERFORMANCE_LAB_REPORT.md#L52)  
Local measurements isolate Node + Postgres 18.6 on loopback (`127.0.0.1`, `<1ms` RTT), omitting internet WAN latency, Neon Serverless cold-starts, multi-region TLS handshakes, and PgBouncer transaction-pool multiplexing limits. Real `10k`-VU capacity requires horizontally scaled compute + multi-instance pool budgeting + `SEQUENCE` counters + distributed k6 testing against production-topology hardware.

### Q20. What did the Performance Lab prove when pushing both `50`-way Payment Idempotency and `30`-way Bed Contention storms?
**Source Proof:** [`PERFORMANCE_LAB_REPORT.md` (`Sec 3`)](../performance/PERFORMANCE_LAB_REPORT.md#L33)  
- **`50`-way simultaneous `POST /api/bills/:id/payments` with identical `Idempotency-Key`:** resolved in **`128.15ms`** (`1`× `201`, `49`× `200 Replayed`, `0`× `5xx`, exact single charge committed).
- **`30`-way simultaneous `POST /api/admissions` targeting `1` `AVAILABLE` bed:** resolved in **`74.26ms`** (`1`× `201`, `29`× `409 BED_NOT_AVAILABLE`, `0`× `5xx`).
- Immediately afterward, `verify:invariants`, `verify:privileges`, and `audit:export` + offline `audit:verify` (`7,415` records) all passed with zero corruption.

---

## Domain C — Concurrency, Locking & Payment Idempotency (`Q21–Q30`)

### Q21. Explain your global lock hierarchy (`Bill -> Admission -> Bed`) and why out-of-order locking deadlocks (`40P01`).
**Source Proof:** [`src/lib/db-locks.ts`](../../src/lib/db-locks.ts#L16-L48)  
Discharge locks `Bill` before updating `Admission` and releasing `Bed`; bill adjustments/payments lock `Bill`; admission creation acquires `Bed FOR UPDATE NOWAIT` before creating the `Admission` and `Bill`. Enforcing one strict total order (`Bill -> Admission -> Bed`) across every transaction prevents cyclic lock waits (`TX1` holds `Bed` waiting on `Bill` while `TX2` holds `Bill` waiting on `Bed`).

### Q22. How did `lockBedNowait` (`FOR UPDATE NOWAIT` + `55P03`) eliminate `500` timeouts seen during Stage D (`R-10`)?
**Source Proof:** [`src/lib/db-locks.ts`](../../src/lib/db-locks.ts#L120-L125), [`src/services/ward-admission-service.ts`](../../src/services/ward-admission-service.ts)  
Under blocking `FOR UPDATE`, 8 parallel callers targeting 1 bed queued inside Postgres (`>20s` interactive TX timeout over Neon WAN), causing callers `7` and `8` to throw `500 P2028`. Switching to `SELECT "id" FROM "Bed" WHERE "id" = $1 FOR UPDATE NOWAIT` fails contending sessions in milliseconds (`SQLSTATE 55P03`), caught cleanly and translated to `409 BED_NOT_AVAILABLE` (`0`× `500`).

### Q23. Walk through how `Payment Idempotency` handles a retry arriving *after* the final payment settled the bill (`balancePaise === 0`).
**Source Proof:** [`src/services/billing-service.ts`](../../src/services/billing-service.ts#L605-L654), [`PAYMENT_IDEMPOTENCY.md`](../finance/PAYMENT_IDEMPOTENCY.md#L49)  
A naive implementation checks `if (bill.balancePaise <= 0) throw 409` first—which wrongly rejects retries of the very payment that brought balance to `₹0.00`. Instead, `recordPaymentWithStatus` runs **both** a lock-free pre-TX lookup AND a lock-first `findIdempotentPayment(tx, billId, key)` immediately after `lockBillForUpdate(tx, billId)`, **before** evaluating `balancePaise <= 0` or `amountPaise > balancePaise`. Settled retries return `200 OK` (`Idempotency-Replayed: true`) cleanly.

### Q24. Why was moving `FULL_BILL_INCLUDE` outside `withTransaction` essential to surviving `10`-way WAN payment bursts?
**Source Proof:** [`src/services/billing-service.ts`](../../src/services/billing-service.ts#L620-L744)  
Under `~295ms` Neon WAN latency, loading nested `patient` + `admission` + `bed` + `ward` + `items` + `payments` + `recordedBy` joins inside `Bill FOR UPDATE` held the row lock `~2s` per caller, starving queued callers `7–10` past `20,000ms` (`P2028`). Moving idempotency lookup before relation reads and fetching `fetchFullBill(prisma, billId)` *after* `COMMIT` cut lock hold time sharply—all `10` concurrent callers finished cleanly in `19.0s` (`1` charge + `9` replays, `0` errors).

### Q25. Why did you choose `(billId, idempotencyKey)` scoped uniqueness over global `@@unique([idempotencyKey])`, and how are `NULL` keys handled?
**Source Proof:** [`prisma/schema.prisma`](../../prisma/schema.prisma#L338), [`PAYMENT_IDEMPOTENCY.md`](../finance/PAYMENT_IDEMPOTENCY.md#L33-L35)  
Scoping uniqueness to `("billId", "idempotencyKey")` prevents predictable/client-reused tokens on Bill A from accidentally blocking Bill B, while binding `billId` inside `computePaymentRequestHash` still catches mismatched reuse. Standard PostgreSQL unique indexes treat `NULL` values as distinct, preserving backward compatibility for any legacy rows with `idempotencyKey IS NULL` (`tested in payment-idempotency.pg.test.ts`).

### Q26. What happens if a client receives an ambiguous timeout (`P2028`) or network disconnect during payment submission?
**Source Proof:** [`src/services/billing-service.ts`](../../src/services/billing-service.ts#L745-L760), [`src/app/(dashboard)/billing/[id]/page.tsx`](../../src/app/(dashboard)/billing/%5Bid%5D/page.tsx), [`tests/unit/payment-timeout-recovery.test.ts`](../../tests/unit/payment-timeout-recovery.test.ts)  
1. Server side: if `withTransaction` throws `P2028`, `recordPaymentWithStatus` checks `findIdempotentPayment(prisma, billId, key)`: if the concurrent transaction actually committed, it validates `requestHash` and returns `{ bill, replayed: true }` (`200`). If the TX rolled back, `(billId, key)` was never committed, so client retry runs fresh without poison-lock (`tests/pg/payment-idempotency.pg.test.ts` proves `422` + crash + `55P03` recovery).
2. UI side: `payAttemptKeyRef` retains `pay_${crypto.randomUUID()}` across failed submits until fields change or `2xx` returns.

### Q27. What is your idempotency key retention policy, and why?
**Source Proof:** [`PAYMENT_IDEMPOTENCY.md`](../finance/PAYMENT_IDEMPOTENCY.md#L30-L35)  
`idempotencyKey` and `requestHash` live directly on immutable `"Payment"` rows with **zero TTL expiration or automated cache eviction**. Financial deduplication persists as long as ledger rows are retained so delayed retries hours/days later can never double-charge an invoice.

### Q28. Why did patient deduplication choose `pg_advisory_xact_lock` on NFKC `(canonicalName, canonicalPhone)` instead of a `UNIQUE` index on phone?
**Source Proof:** [`src/lib/db-locks.ts`](../../src/lib/db-locks.ts#L80-L92), [`src/lib/patient-identity.ts`](../../src/lib/patient-identity.ts), [`tests/pg/e1-remediation.pg.test.ts`](../../tests/pg/e1-remediation.pg.test.ts)  
In Indian clinical operations, multiple family members (children, elderly dependents) legitimately share a single guardian phone number, and twins occasionally share identical names and phones (allowed explicitly via `confirmDuplicate` + `>=10`-char `AuditLog` justification). A DB unique constraint on `phone` or `(name, phone)` would break real hospital workflows; a transaction-scoped `pg_advisory_xact_lock(hashtextextended(...))` serializes racing duplicates atomically while allowing intentional family/twin workflows cleanly.

### Q29. How do you guarantee `Consultation` immutability and prevent double-submission races (`H-02`)?
**Source Proof:** [`src/services/consultation-service.ts`](../../src/services/consultation-service.ts), [`tests/pg/e1-remediation.pg.test.ts`](../../tests/pg/e1-remediation.pg.test.ts)  
`saveConsultation` verifies `DOCTOR` role (`ADMIN` rejected), locks the parent `Appointment` row (`FOR UPDATE`), uses conditional compare-and-set transition (`status !== 'COMPLETED'`) + `Appointment` status check, stamps `authoredByUserId`, and blocks post-completion overwrites with `409 CONSULTATION_LOCKED`. Runtime Postgres role `hims_app` additionally lacks `UPDATE`/`DELETE` grants on `"Consultation"` and `"PrescriptionItem"`.

### Q30. How do you prevent two concurrent `ADMIN` requests from deactivating/demoting the last active administrator (`H-11`)?
**Source Proof:** [`src/lib/db-locks.ts`](../../src/lib/db-locks.ts#L95-L115), [`src/services/user-service.ts`](../../src/services/user-service.ts), [`tests/pg/gate2-concurrency.pg.test.ts`](../../tests/pg/gate2-concurrency.pg.test.ts)  
Without locking, two concurrent `PATCH /api/users/:id` calls (`User A` disables `User B` while `User B` disables `User A`) each count `2` active admins under default `READ COMMITTED` and leave `0` active admins. Locking all active `ADMIN` rows deterministically (`ORDER BY "id" ASC FOR UPDATE` via `lockActiveAdminsForUpdate`) before checking remaining active admin count serializes both requests cleanly so at least `1` active admin always survives (`409` on last-admin removal).

---

## Domain D — Financial Integrity & Clinical Workflows (`Q31–Q40`)

### Q31. Why store money in `INT4` paise (`ADR-003`) instead of IEEE-754 floats or `DECIMAL`/`NUMERIC`?
**Source Proof:** [`src/lib/money.ts`](../../src/lib/money.ts), [`prisma/schema.prisma`](../../prisma/schema.prisma#L286-L293)  
IEEE-754 binary floats suffer rounding drift (`0.1 + 0.2 !== 0.3`). Storing exact integer paise (`₹1.00 = 100` paise) and parsing user string inputs via `rupeesToPaise()` / `percentToBps()` avoids floating-point arithmetic everywhere. Half-up GST computes deterministically via `Math.floor((taxablePaise * taxRateBps + 5000) / 10000)`. Trade-off: PostgreSQL `INT4` caps single totals cleanly at `₹2,14,74,836.47` (`INT4_MAX`), guarded cleanly before hitting Postgres numeric overflow (`GM-04a`).

### Q32. Which `14` invariants do SQL `CHECK` constraints enforce inside PostgreSQL regardless of API code?
**Source Proof:** [`20261216000000_financial_check_constraints/migration.sql`](../../prisma/migrations/20261216000000_financial_check_constraints/migration.sql), [`20261217030000_payment_idempotency/migration.sql`](../../prisma/migrations/20261217030000_payment_idempotency/migration.sql), [`scripts/verify-pg-objects.ts`](../../scripts/verify-pg-objects.ts#L39-L52)  
Positive `BillItem` quantities & `total = qty * unitPrice`; non-negative `Bill` subtotal/tax; `0 <= discount <= subtotal`; `0 <= taxRateBps <= 10000`; exact `grandTotal = subtotal - discount + tax` and `balance = grandTotal - amountPaid` formulas; `0 <= amountPaid <= grandTotal`; `Payment.amountPaise > 0`; `Payment_idempotency_key_len` (`8–128` trimmed no-whitespace); `Payment_request_hash_present` (`64` chars whenever key present); and `Discharge_override_reason_required` (`>= 10` trimmed chars whenever `adminOverrideUsed = true`).

### Q33. Why do `Bill.subtotalPaise`, `grandTotalPaise`, and `balancePaise` all pass through one single recalculation path?
**Source Proof:** [`src/services/billing-service.ts` (`recalculateBillInTx`)](../../src/services/billing-service.ts#L106-L144)  
Independent partial updates (adding/editing/deleting an item vs changing discount vs changing tax rate) risk formula drift (`R-12`: pre-fix direct discount edit hit SQL `23514 -> 500`). Funnelling every mutation through `recalculateBillInTx(tx, billId, overrides)` guarantees consistent integer math and maps validation violations to clean `422` `AppError`s.

### Q34. Walk through the `Discharge Gate` (`409` block vs audited `ADMIN` override).
**Source Proof:** [`src/services/discharge-service.ts`](../../src/services/discharge-service.ts), [`scripts/verify-live-workflow.ts`](../../scripts/verify-live-workflow.ts)  
Inside one transaction locking `Bill -> Admission -> Bed`, `processDischarge` requires `bill.balancePaise === 0` before closing an inpatient stay. `RECEPTION` is strictly blocked with `409` if dues remain (`> ₹0.00`). Only `ADMIN` may pass `adminOverride: true` plus an `overrideReason` (`>= 10` chars enforced by Zod AND SQL `CHECK`), writing an immutable `DISCHARGE_DUES_OVERRIDE` `AuditLog` entry atomically as `Admission` moves to `DISCHARGED` and `Bed` releases to `AVAILABLE`.

### Q35. How is clinical privacy (`DOCTOR` isolation & `RECEPTION` redaction) enforced at the PostgreSQL query layer?
**Source Proof:** [`src/services/appointment-service.ts`](../../src/services/appointment-service.ts), [`src/services/patient-service.ts`](../../src/services/patient-service.ts), [`src/services/billing-service.ts`](../../src/services/billing-service.ts#L229-L235), [`tests/pg/gate3-dto-pagination.pg.test.ts`](../../tests/pg/gate3-dto-pagination.pg.test.ts)  
1. `DOCTOR` queries filter appointments/admissions/profiles by care involvement (`doctorId`), reject cross-doctor reads (`403`), and exclude peer `bill`/`payment` financials and `patient.phone` from appointment lists.  
2. `RECEPTION` billing/appointment projections (`getBillById`, `listAppointments`) strip sensitive clinical notes/diagnoses/prescriptions inside Prisma `select` projections before data leaves PostgreSQL, returning `{ redacted: true }` metadata only.  
3. `listDoctors` omits personal email/phone/linked `user` fields for non-`ADMIN` actors.

### Q36. Why do `Admission` and `Appointment` bills enforce `1:1` uniqueness (`@unique`)?
**Source Proof:** [`prisma/schema.prisma`](../../prisma/schema.prisma#L284-L285), [`tests/pg/e1-remediation.pg.test.ts`](../../tests/pg/e1-remediation.pg.test.ts)  
Every IPD admission auto-creates exactly one ledger bill (`DUPLICATE_ADMISSION_BILL` `409` on concurrent `POST /api/bills`), ensuring payments, discharge gate checks, and itemized bed-stay pre-fills never split across orphaned invoices for the same encounter.

### Q37. How does `Billing/[id]/page.tsx` eliminate currency UI mistakes while keeping server authority?
**Source Proof:** [`src/app/(dashboard)/billing/[id]/page.tsx`](../../src/app/(dashboard)/billing/%5Bid%5D/page.tsx), [`src/lib/money.ts`](../../src/lib/money.ts)  
UI converts INR input text strictly via `rupeesToPaise()` (rejecting `> 2` decimals or float inaccuracy) and disables post-discharge item changes cleanly, while backend services independently validate `.strict()` integer paise bounds, re-check `admission.status === 'DISCHARGED'` inside `Bill FOR UPDATE`, and compute line totals (`quantity * unitPricePaise`) purely server-side.

### Q38. Why do `Ward` and `Bed` rates coexist, and why can't Receptionists toggle beds to `MAINTENANCE`?
**Source Proof:** [`src/validators/ward.ts`](../../src/validators/ward.ts), [`scripts/verify-live-workflow.ts`](../../scripts/verify-live-workflow.ts#L180-L187)  
Ward carries default `dailyRatePaise` while individual beds support room/tier overrides. Bed availability (`AVAILABLE` / `MAINTENANCE`) directly affects hospital capacity and bypass checks, so `PATCH /api/beds/[id]` enforces `ADMIN` role (`403` for `RECEPTION`/`DOCTOR`) and logs audited `BED_STATUS_CHANGED` events.

### Q39. How were duplicate or conflicting billing calculations avoided across UI summary cards, `check-invariants.ts`, and `billing-service.ts`?
**Source Proof:** [`src/lib/money.ts`](../../src/lib/money.ts), [`scripts/check-invariants.ts`](../../scripts/check-invariants.ts#L67-L82), [`src/services/billing-service.ts`](../../src/services/billing-service.ts#L123-L128)  
Every layer—runtime recalculation, pure unit specs, AND `npm run verify:invariants`—calls the exact same `calculateBillTotals()` and `computeLineTotalPaise()` pure functions inside `src/lib/money.ts`.

### Q40. What happens in `verify:invariants`, and what does passing it prove (and not prove)?
**Source Proof:** [`scripts/check-invariants.ts`](../../scripts/check-invariants.ts)  
It reads every `OCCUPIED` bed, `ADMITTED` admission, and `Bill` with items & payments, asserting 1-to-1 active bed/admission bijection, zero duplicate active patient admissions, exact line totals, and exact `subtotal`/`tax`/`grandTotal`/`amountPaid`/`balance`/`paymentStatus` recomputation. It proves ledger & capacity mathematical consistency, not business authorization correctness (which RBAC/audit verify).

---

## Domain E — Security, Privilege Separation, Audit Exports, DR & Threat Boundaries (`Q41–Q50`)

### Q41. Explain how your PostgreSQL `LoginAttempt` throttling resists distributed `X-Forwarded-For` spoofing and NAT false lockouts (`GM-01`).
**Source Proof:** [`src/lib/rate-limit.ts`](../../src/lib/rate-limit.ts), [`tests/pg/e1-remediation.pg.test.ts`](../../tests/pg/e1-remediation.pg.test.ts)  
1. Trusted hosting headers precedence: `x-vercel-forwarded-for` -> `cf-connecting-ip` -> `x-real-ip` -> rightmost `x-forwarded-for` (preventing attacker-prepended fake IPs).  
2. Separate dual buckets: `(IP + canonicalEmail)` (`5 / 10m`) + `canonicalEmail` (`10 / 10m`) stop IP rotation brute-force against a user account without locking out unrelated staff sharing a hospital NAT gateway (only soft `50 / 2m` NAT burst limit applies to `IP`).  
3. Atomic `INSERT ... ON CONFLICT DO UPDATE` avoids read-modify-write races (`10` parallel hits record `10` increments) and fails **closed** (`500`, zero token issuance) on database outage (`ADR-011`).

### Q42. Why was running the Next.js app as `neondb_owner` a `P0` vulnerability, and what did Neon `create_postgres_role` miss by default?
**Source Proof:** [`DATABASE_PRIVILEGE_SEPARATION.md`](../security/DATABASE_PRIVILEGE_SEPARATION.md#L1-L40), [`prisma/sql/privilege-separation.sql`](../../prisma/sql/privilege-separation.sql)  
`neondb_owner` belongs to `neon_superuser` and owns all tables, meaning a runtime compromise could drop tables, disable `trg_audit_log_immutable`, or run `SET LOCAL hims.allow_audit_purge = 'on'`. Worse, empirical inspection proved Neon's built-in `create_postgres_role` (`read_write` / `read_only`) still granted `hims_app` `DELETE` on `AuditLog` / `Payment` / `_prisma_migrations` + auto `ALTER DEFAULT PRIVILEGES`, and let `hims_audit_reader` `SELECT` `User.passwordHash` and `Patient` PHI. Hardening explicitly revoked `PUBLIC`, stripped Neon defaults, locked future defaults fail-closed, and restricted `prevent_audit_log_mutation()` via `pg_has_role(current_user, table_owner_oid, 'MEMBER')`.

### Q43. Inspect the exact `18`-table least-privilege split between `hims_app`, `hims_audit_reader`, and `neondb_owner`.
**Source Proof:** [`POSTGRES_PERMISSION_MATRIX.md`](../security/POSTGRES_PERMISSION_MATRIX.md), [`scripts/verify-privileges.ts`](../../scripts/verify-privileges.ts)  
- **`hims_app`:** `USAGE` only on `public`; `SELECT, INSERT` ONLY on append-only ledgers (`AuditLog`, `Payment`, `Consultation`, `PrescriptionItem`, `Discharge`); `SELECT, INSERT, UPDATE, DELETE` ONLY on `BillItem` and `LoginAttempt`; `SELECT, INSERT, UPDATE` on the `10` operational/counter tables (`Patient`, `User`, `Bill`, `Admission`, etc.); **zero access** to `_prisma_migrations`.
- **`hims_audit_reader`:** `SELECT` strictly on `"AuditLog"` (`0` access to clinical/financial/auth PII tables, `0` mutations).
- **`neondb_owner`:** Offline migrations & maintenance only (`MIGRATION_DATABASE_URL`, never stored in Vercel runtime `DATABASE_URL`).

### Q44. Why does `hims_app` pass Neon PgBouncer `-pooler` (`?pgbouncer=true`) in production without session conflicts?
**Source Proof:** [`DATABASE_PRIVILEGE_SEPARATION.md` (`Sec 3`)](../security/DATABASE_PRIVILEGE_SEPARATION.md#L48-L55), [`tests/pg/privilege-separation.pg.test.ts`](../../tests/pg/privilege-separation.pg.test.ts#L590-L602)  
Setting `?pgbouncer=true&sslmode=require` instructs Prisma Client to avoid conflicting named prepared statements across PgBouncer's recycled backend connections during normal queries, while interactive `withTransaction()` sessions (`Bill FOR UPDATE`, `Bed NOWAIT`, `pg_advisory_xact_lock`) remain pinned to one Postgres backend connection for transaction scope cleanly. Verified across `12` concurrent `-pooler` queries, `39` staging PG tests, and live Vercel traffic.

### Q45. How did Stage 4 execute the production privilege cutover without simultaneous irreversible risk?
**Source Proof:** [`DISASTER_RECOVERY.md`](../operations/DISASTER_RECOVERY.md), Git commits `cae0a4b` -> `076d091`  
1. Restored and verified prior snapshot `snap-billowing-river-avk96bsl` into `dr-drill-20261217` (proving rollback + repeatability first).  
2. Took fresh checkpoint `snap-nameless-cherry-avm91iis` on `production`.  
3. Applied `20261217040000` migration + privilege matrix + `14` zero-write `42501` probes on `production` while live Vercel still ran the working connection cleanly.  
4. Deployed updated code `cae0a4b` first (`● Ready`).  
5. Rotated Vercel `Preview` & `Production` `DATABASE_URL` secrets via stdin (zero secrets logged) -> redeployed -> verified health, RBAC, UI, `pg_stat_activity` (`hims_app`), and `verify:invariants`.

### Q46. Why wasn't PostgreSQL trigger + `hims_app` privilege separation enough without Milestone 03 audit exports?
**Source Proof:** [`AUDIT_EXPORT_VERIFICATION.md` (`Sec 1`)](../security/AUDIT_EXPORT_VERIFICATION.md#L8-L15), [`ADR-019`](../decisions.md)  
`pg_has_role` protects against `hims_app` runtime escalation, **but** any compromise of `neondb_owner` or the Neon account can drop triggers or overwrite `"AuditLog"` directly. Even an internal SHA-256 hash chain can be rewritten end-to-end by an attacker owning the DB. Keeping `Ed25519` private keys outside Neon and verifying exported `records.jsonl` + `manifest.json` offline against external public keys/checkpoints defeats DB-owner tampering.

### Q47. Walk through all `6` tamper scenarios your Milestone 03 verifier catches cleanly without touching any database.
**Source Proof:** [`src/lib/audit-export.ts`](../../src/lib/audit-export.ts#L229-L390), [`tests/unit/audit-export.test.ts`](../../tests/unit/audit-export.test.ts)  
1. **Field/detail edit:** caught by `RECORDS_DIGEST_MISMATCH` + `RECORD_HASH_MISMATCH` + downstream `CHAIN_BREAK`.  
2. **`null`/timestamp spoofing:** canonical JSON explicitly encodes `actorUserId: null` and UTC ISO millisecond timestamps -> caught by `RECORD_HASH_MISMATCH`.  
3. **Middle or tail deletion:** caught by `RECORD_COUNT_MISMATCH` + `SEQ_GAP` + `CHAIN_BREAK` / `TAIL_MISMATCH`.  
4. **Forged insertion:** caught by `RECORD_COUNT_MISMATCH` + `TAIL_MISMATCH`.  
5. **Reordering two identical-timestamp records:** caught by monotonic total-order assertion `(createdAt ASC, id ASC)` -> `SORT_ORDER_VIOLATION` + `CHAIN_BREAK`.  
6. **Whole-chain attacker recomputation:** caught by `SIGNATURE_INVALID` (`Ed25519` public key outside Neon) and `CHECKPOINT_ANCHOR_MISMATCH` against retained prior manifests.

### Q48. What concrete Disaster Recovery RTO/RPO metrics were actually measured vs inferred?
**Source Proof:** [`DISASTER_RECOVERY.md` (`Sec 1–2`)](../operations/DISASTER_RECOVERY.md#L10-L31)  
Measured directly in `dr-drill-20261217` (`snap-billowing-river-avk96bsl` -> `br-nameless-hat-avzn0c3q`): Neon branch restoration completed in `~5s`, and the full verification + forward migration (`6 -> 8`) + privilege repeatability/rollback/re-apply + `verify:invariants` drill finished in `1m6s`. Neon Free provides `6 hours` continuous PITR (`history_retention_seconds: 21600`) and `1` manual snapshot slot (requiring checkpoint rotation before DDL releases; paid tier required for `>= 7–30` day enterprise retention).

### Q49. Why do `scripts/reset-demo.ts` and `tests/unit/db-safety.test.ts` exist, and how did Milestone 02 harden them further?
**Source Proof:** [`scripts/reset-demo.ts`](../../scripts/reset-demo.ts), [`src/lib/db-safety.ts`](../../src/lib/db-safety.ts), [`DATABASE_PRIVILEGE_SEPARATION.md`](../security/DATABASE_PRIVILEGE_SEPARATION.md#L64)  
`assertSafeDemoReset` refuses `NODE_ENV=production`, requires `ALLOW_DEMO_RESET=true`, and requires explicit `CONFIRM_DB_HOST=<hostname>` for remote hosts. Post-Milestone 02, even if every env check were bypassed under a compromised Vercel runtime (`hims_app`), PostgreSQL itself rejects line `34` (`tx.auditLog.deleteMany()`) with `42501: permission denied for table AuditLog` — verified empirically (`RESET_AS_HIMS_APP_EXIT: 1`).

### Q50. What are the 3 most honest limitations a principal security/compliance reviewer should still challenge on HIMSS?
**Source Proof:** [`README.md` (`Sec 7, 13`)](../../README.md), [`POSTGRES_PERMISSION_MATRIX.md` (`Sec 4`)](../security/POSTGRES_PERMISSION_MATRIX.md#L56-L65), [`AUDIT_EXPORT_VERIFICATION.md` (`Sec 5`)](../security/AUDIT_EXPORT_VERIFICATION.md#L56-L60)  
1. **Legal/Compliance & Cloud IAM Scope:** Technical controls (synthetic `@hims.demo` accounts, RBAC, Postgres role separation, CSP, DPDP notes) do **not** equal legal/HIPAA/DPDP certification—public demo seed credentials, private VPC peering, SIEM log retention (`180`-day CERT-In), WORM bucket immutability, and cloud IAM reviews must be completed before onboarding real patient data.
2. **Coordinated Key + Owner Compromise Boundary:** If an attacker compromises `neondb_owner`, **and** steals the external `Ed25519` private key, **and** deletes external checkpoint archives, cryptographic audit verification cannot defeat simultaneous root compromise across both planes.
3. **Permitted-CRUD Application Logic Risk:** `hims_app` intentionally holds `UPDATE` on mutable operational rows (`Patient`, `Bill`, `User`) so legitimate clinical flows work; defending those mutations relies on application RBAC (`assertPermission`), Zod validation, and immutable external audit trails rather than DB read-only locks.
