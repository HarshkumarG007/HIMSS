# Testing Strategy & Acceptance Matrix (`testing.md`)

## 1. Test Stack
- **Runner:** `vitest` (fast TypeScript unit, service-integration, RBAC, and API-level workflow tests).
- **Execution Command:** `npm test` (plus `npm run build` typecheck & bundle validation).

## 2. Unit Tests
- **UHID & Bill Number Formatting:** Sequential format `HIMS-YYYY-NNNNN` and zero-padding.
- **Monetary Calculations (`src/lib/money.ts`):**
  - `subtotalPaise` from multiple categories (`ROOM_BED`, `PROCEDURE`, `PHARMACY`, etc.).
  - Discount + basis-point tax rounding in integer paise (zero float drift).
  - Partial payment, full settlement, and `UNPAID | PARTIALLY_PAID | PAID` transitions.
  - Rejecting negative quantities, negative prices, discount exceeding subtotal, and overpayment.
- **Zod Input Validation:** Invalid phone/date/role/status payloads rejected cleanly.
- **State Transitions:** Appointment and Bed status transition validators.

## 3. Database Integration & Concurrency Tests
- **Connection URL Split (Production Pooler vs. Direct Test Endpoint):**
  - Application/Vercel runtime (`DATABASE_URL`) uses Neon's PgBouncer `-pooler` endpoint for short, stateless serverless queries.
  - Real PostgreSQL integration suites (`PG_TEST_DATABASE_URL`, `npm run test:pg`) MUST target Neon's **direct** non-pooler endpoint (or local Docker/CI `postgres:18`), because tests hold multi-statement interactive transactions (`FOR UPDATE`, `pg_advisory_xact_lock`, `SET LOCAL ROLE`) that require single-backend session affinity without PgBouncer transaction-mode pooling disconnects. `tests/pg/pg-test-helper.ts` pairs this with `max: 24` headroom and fail-fast `connectionTimeoutMillis: 5000` (backed by in-transaction `fetchFullBill(tx)` + `relationJoins`, keeping measured 8-way burst `pg_stat_activity` peak at `10 < 16`) and `vitest.pg.config.ts` runs single-fork (`pool: "forks"`, `maxWorkers: 1`, `fileParallelism: false`).
- **Patient Creation & Search:** Unique UHID persisted; duplicate `(fullName, phone)` rejected (`409`).
- **Appointment Slot Conflict:** Booking two active appointments for the same doctor and timestamp fails with `409`; booking after `CANCELLED` succeeds.
- **Consultation Atomicity:** Saving consultation persists `PrescriptionItem[]` and updates `Appointment.status` to `COMPLETED`.
- **Bed Mutual Exclusion:** Allocating an `OCCUPIED`, `CLEANING`, or `MAINTENANCE` bed fails with `409`; concurrent attempts to allocate the same `AVAILABLE` bed yield exactly 1 success and 1 `409` failure.
- **Discharge Integrity:**
  - Discharging with `balancePaise > 0` without override fails (`409`), leaving admission `ADMITTED` and bed `OCCUPIED`.
  - Reception attempting `allowPendingDuesOverride` fails (`403`).
  - Admin override with valid reason succeeds, writes `AuditLog`, marks `DISCHARGED`, and releases bed to `AVAILABLE`.
  - Standard zero-balance discharge succeeds, sets `Admission.status = DISCHARGED`, and sets `Bed.status = AVAILABLE`.

## 4. Security & RBAC Tests
- Unauthenticated calls to `/api/patients`, `/api/appointments`, `/api/admissions`, `/api/bills`, `/api/discharges`, `/api/users` return `401`.
- `RECEPTION` calling `/api/users` (`POST/PATCH`), `/api/doctors` (`POST`), `/api/audit-logs`, or unpaid discharge override returns `403`.
- `DOCTOR` calling `/api/patients` (`POST`), `/api/bills` (`POST`), or `/api/discharges` (`POST`) returns `403`.
- `DOCTOR` attempting to record a consultation for another doctor's appointment returns `403`.
- Responses never expose `passwordHash`, `AUTH_SECRET`, or stack traces.

## 5. End-to-End 8-Step Verification Checklist
1. Register synthetic patient -> verify unique UHID + profile lookup.
2. Book appointment -> verify list visibility & duplicate-slot prevention.
3. Log in as Doctor -> open appointment -> record consultation + prescriptions -> verify `COMPLETED`.
4. Log in as Reception -> admit patient + allocate `AVAILABLE` bed -> verify bed becomes `OCCUPIED` and blocked from second admission.
5. Create itemized bill (`ROOM_BED` + `CONSULTATION` + `LABORATORY`) -> verify subtotal/tax/total/balance.
6. Attempt discharge with pending dues -> verify blocked (`409`) with clear message.
7. Record payment settling full balance -> verify `PAID` and `balancePaise === 0`.
8. Complete discharge -> verify `Admission = DISCHARGED`, `Bed = AVAILABLE`, and full patient profile timeline.

## 6. Responsive & UI Smoke Checklist
- Verify login, dashboard, tables, and workflow forms at **Desktop (`1280px`)**, **Tablet (`768px`)**, and **Mobile (`375px`)** viewports without horizontal overflow or clipped actions.
