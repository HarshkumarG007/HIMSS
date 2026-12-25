# HIMSS Portal — Verification Evidence Log (`VERIFICATION.md`)

**Repository:** `HarshkumarG007/HIMSS` · **Live App:** `https://himss-portal.vercel.app` · **Last Updated:** `2026-12-26 IST`

This document records **exact executed commands, CI runs, database migration states, restore-drill metrics, and live smoke-test evidence**. Every number reflects observed tool output rather than target goals.

> **Evaluation Scope:** All tests and live demos run strictly against synthetic `@hims.demo` data. Passing application tests does not constitute legal, clinical, or regulatory certification (`DPDP Act 2023`, `CERT-In`, `ABDM`, `HIPAA`).

---

## 1. Environment & Database Migration Matrix

| Environment | Branch / Host / Engine | Applied Migrations | Catalog & Privilege Checks | Invariants / Reconciliation |
| :--- | :--- | :--- | :--- | :--- |
| **Neon `production`** | `br-snowy-mountain-avv99u0g` · `neondb` · PG 18.7 | **`16`** (`20261215000000`–`20261219030000`) | `prisma migrate diff --exit-code`: `No difference detected.` · `PG_OBJECTS OK` · `PRIVILEGES OK` | `INVARIANTS OK`: `1` occupied bed == `1` active admission, `1` bill, `32` `AuditLog` trigger hashes · `AUDIT EXPORTS RECONCILED OK`: `8` `COMPLETE` checkpoints |
| **Neon `audit-staging`** | `br-wild-block-av7xfwnw` · `himss_pg_test` · PG 18.7 | **`16`** (`20261215000000`–`20261219030000`) | `PG_OBJECTS OK` · `PRIVILEGES OK` | `INVARIANTS OK`: `51` occupied beds == `51` active admissions, `229` bills, `828` `AuditLog` trigger hashes (post-Sprint-1 PG run) |
| **PITR Backup Branch** | `pre-increment2-20261219` (`br-nameless-term-avvzptk9`, `no_compute`) | Frozen at `12` (`parent_lsn: "0/23B8300"`) | Preserved read-only recovery point | Rehearsed via clone below (never modified directly) |
| **Restore-Drill Clone** | `restore-drill-inc2-20261219` (`br-aged-moon-avq1tk3q`) | Migrated `12 -> 16` cleanly (**branch deleted post-drill**, `storage_deleted`) | `PRIVILEGES APPLIED` · `No difference detected.` · `PG_OBJECTS OK` · `PRIVILEGES OK` | `INVARIANTS OK`: `1` bed == `1` admission, `1` bill, `32` trigger hashes · `8` `COMPLETE` export checkpoints |
| **GitHub Actions CI** | `mirror.gcr.io/library/postgres:18` (ephemeral container) | **`16`** applied from empty DB | `migrate status` + `migrate diff` + `PG_OBJECTS OK` + `PRIVILEGES OK` | `2x` consecutive full `test:pg` + `browser-verify` Playwright Chromium + `audit:verify:exports` + `verify:invariants` |

---

## 2. Increment 2 Closure & Restore-Drill Evidence (`692ea8f`)

### Root Cause of Earlier CI Failure (`50358249828` / Job `155353200271`)
- **Defect:** `IDENTITY nextval()` assigned `AuditLog.seq` lock-free *before* `trg_audit_log_seal_chain` acquired `AuditChainState WHERE id = 1 FOR UPDATE`, allowing concurrent inserts to invert `seq` vs serialized `prevHash` ordering (`DB_CHAIN_BREAK: seq=248/249`).
- **Fix (Additive Migrations):**
  - `20261219020000_serialize_audit_seq_in_chain_trigger`: assigns `NEW."seq"` inside the `AuditChainState FOR UPDATE` lock.
  - `20261219030000_prevent_audit_seq_rewind`: guards `pg_catalog.setval` forward-only (`NOT is_called OR last_value < v_next_seq`) plus one-time catch-up block.

### Verified Runs for Increment 2
- **`audit-staging` Focused Verification:** `3/3` consecutive `increment2.pg.test.ts` runs (`47.89s`, `48.60s`, `47.31s`) covering an `8`-way concurrent `hims_app` barrier, contiguous `seq[i] === seq[i-1] + 1`, `prevHash === prior.recordHash`, TX rollback zero-gap continuity, `AuditLog_seq_seq.last_val >= MAX(seq)`, and `hims_app` `UPDATE`/`DELETE` rejection.
- **`audit-staging` Full 8-Suite PG Runs:** `2x` consecutive passes (`Pass 1: 650.96s`, `Pass 2: 646.16s` — `8/8` suites, `50/50` tests both times).
- **GitHub Actions CI Run [`50368591953`](https://github.com/HarshkumarG007/HIMSS/actions/runs/50368591953) (`692ea8f`):** `completed / success` (`verify: success`, `pg-verify: success`, `browser-verify: success`, `release: success`, `pg-staging: skipped`).
- **PITR Restore Drill (`restore-drill-inc2-20261219`):** Branch became `ready` in `~1s` (`19:18:39Z -> 19:18:40Z`); forward migration `12 -> 16`, `apply-privilege-separation.ts`, `migrate diff`, `verify:pg-objects`, `verify:privileges`, `verify:invariants`, and `audit:verify:exports` all exited `0` in `1m7s`.
- **Production Rollout (`task-8768`, `1m5s`, exit `0`):** Applied `20261219020000` and `20261219030000` to Neon `production` (`neondb`), verified `PRIVILEGES APPLIED`, `No difference detected.`, `PG_OBJECTS OK`, `PRIVILEGES OK`, `INVARIANTS OK` (`32` hashes), `AUDIT EXPORTS RECONCILED OK` (`8` checkpoints), and live `GET https://himss-portal.vercel.app/api/health` -> `200 OK` (`db: "connected"`).

---

## 3. Milestone 06 Stage B — Sprint 1 Security Hardening (`ADR-027`)

### Source-Verified Findings & Dispositions

| Finding | Severity | Status | Fix / Verification |
| :--- | :--- | :--- | :--- |
| **F-01** Single-IP global account lockout DoS (`login:email:*`) | HIGH | **Fixed** | `src/lib/rate-limit.ts`: require `>= 2` distinct active `login:ip_email:%:<email>` buckets in window before locking `login:email:<email>` (`MIN_DISTINCT_IPS_FOR_EMAIL_LOCK = 2`); verified in unit + real PG (`e1-remediation.pg.test.ts`). |
| **F-02** Blind `cf-connecting-ip` / proxy header spoofing | HIGH | **Fixed** | `extractClientIp`: on Vercel (`VERCEL=1` or `TRUST_PROXY_PLATFORM=vercel`), trust `x-vercel-forwarded-for` exclusively; outside Vercel, honor optional `TRUSTED_IP_HEADER` or `x-vercel-forwarded-for` / `x-real-ip` / rightmost `x-forwarded-for` (dropped blind `cf-connecting-ip`). |
| **F-03** No rate limit on expensive export/report APIs | HIGH | **Fixed** | Added `enforceActorRateLimit` reusing `"LoginAttempt"` (`rl:<scope>:<actorId>`, zero migration): `GET /api/audit-logs/export` (`10 / 60s`), `GET /api/reports/overview` (`30 / 60s`). |
| **F-04** Timing oracle skipping `bcrypt.compare` on missing/disabled user | MEDIUM | **Fixed** | Exported precomputed cost-10 `DUMMY_PASSWORD_HASH` in `src/lib/password.ts`; invoked on `!user || !user.active` in `POST /api/auth/login` before returning `401`. |
| **F-05** Unknown `/api/*` returned HTML 404 | MEDIUM | **Fixed** | Added `src/app/api/[...catchall]/route.ts` (`force-dynamic`) returning JSON `404 NOT_FOUND` with `API_SECURITY_HEADERS` across `GET/POST/PUT/PATCH/DELETE`; `authz-matrix.test.ts` updated to `47` handlers (`31` route files). |
| **F-07** Missing HSTS, COOP, and CORP headers | MEDIUM | **Fixed** | Added `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, `Cross-Origin-Opener-Policy: same-origin`, and `Cross-Origin-Resource-Policy: same-origin` in `next.config.ts`. _(CSP `'unsafe-inline'` nonce migration explicitly deferred pending Next.js 16 dynamic-rendering verification.)_ |
| **F-08** `exportAuditLogsSnapshot` swallowed `AuditExport.create` error | MEDIUM | **Fixed** | Emits structured `[DB_SECURITY_ALERT]` (`AUDIT_EXPORT_CHECKPOINT_FAILED`) and rethrows (fail closed — never returns `"COMPLETE"` without persisted checkpoint). |
| **F-09** Unvalidated `dateOfBirth` claim | — | **False Positive** | `src/validators/patient.ts` already enforces `Date.parse`, non-future, and 125-year bounds at the HTTP boundary. |
| **F-10** Unbounded `request.json()` calls across 21 API routes | MEDIUM | **Fixed** | Added `readJsonBody(request, maxBytes)` in `src/lib/api-response.ts` enforcing `Content-Length` + streaming UTF-8 byte ceiling (`413 PAYLOAD_TOO_LARGE`); `4 KB` on `auth/login`, `64 KB` on the other 20 write routes (`0` raw `request.json()` calls remain). |
| **F-16** `parseListPagination` silently coerced `?page=abc` to `1` | LOW | **Fixed** | Strict integer regex & `Number.isSafeInteger` validation in `src/validators/common.ts` throwing `ZodError` (`400 VALIDATION_ERROR`) while preserving numeric clamping (`page=-1 -> 1`, `limit=999 -> 100`). |

### Local & Staging Verification Evidence (Sprint 1)
- **Raw `request.json(` scan:** `0` matches remaining under `src/app/api`.
- **`npm run typecheck && npm run lint`:** Exit `0` (`0` errors).
- **`npx vitest run`:** **`28` files / `145` tests passed** (`1.93s`).
- **`npm run audit:deps`:** `AUDIT DEPS OK: critical=0, unallowlistedHigh=0, expiredAllowlist=0, allowlistedHigh=1` (`GHSA-7589-6fvf-x4pw` allowlisted until `2027-03-31`).
- **`npm run build:webpack`:** Exit `0` (`/api/[...catchall]` registered cleanly as dynamic route).
- **Real PostgreSQL (`audit-staging` direct endpoint):**
  - `tests/pg/e1-remediation.pg.test.ts`: **`17/17` passed** (`92.86s`), incl. new real-PG single-IP DoS isolation & `enforceActorRateLimit` burst test.
  - `tests/pg/increment2.pg.test.ts`: **`3/3` passed** (`47.71s`) as `neondb_owner` + `hims_app`.
  - `npm run verify:invariants`: `INVARIANTS OK: 51 occupied bed(s) == 51 active admission(s); 229 bill(s) and 828 AuditLog trigger hash(es) verified cleanly.`
- **Playwright Chromium E2E (`verify_browser_e2e.py` under `hims_app` on `audit-staging`):**
  - `PASS: Complete browser E2E, WCAG, responsive (375/768/1280), and Increment 2 refund flow succeeded (UHID=HIMS-2026-01354).`
  - Post-run cleanup: `[cleanup-browser-e2e] Cleaned 1 synthetic [PW-E2E] patient flow(s): HIMS-2026-01354` (append-only `AuditLog` left intact).
- **Total Automated Test Footprint:** **`36` suites / `196` tests** (`28` Vitest / `145` + `8` real PostgreSQL / `51`) + Playwright Chromium E2E (`browser-verify`).
- **GitHub Actions CI Run [`50373480798`](https://github.com/HarshkumarG007/HIMSS/actions/runs/50373480798) (`e12f8a3`):** `completed / success` (`verify: success`, `pg-verify: success`, `browser-verify: success`, `release: success`, `pg-staging: skipped`).
- **Vercel Production (`dpl_4ABB3bjJQ56TeuLtB4KrfSeJD9VB`, `e12f8a3`):** `READY`.
- **Live Read-Only Smoke Checks (`https://himss-portal.vercel.app`):**
  - `GET /api/health` -> `200` (`db: "connected"`, `HSTS`, `COOP: same-origin`, `CORP: same-origin`, `no-store`, `nosniff`)
  - `GET /api/nonexistent` -> `404 application/json` (`NOT_FOUND`)
  - `POST /api/bills/x/refunds` (unauth, same-origin) -> `401 UNAUTHORIZED`
  - `POST /api/auth/login` (>4 KB) -> `413 PAYLOAD_TOO_LARGE`
  - `POST /api/bills/x/refunds` (cross-origin) -> `403 FORBIDDEN_ORIGIN`
  - `GET /login` -> `200` (`HSTS`, `COOP`, `CORP`, `XFO: DENY`, `nosniff`, `CSP`)

---

## 4. Milestone 06 Stage C — Strict CSP Nonces (`ADR-028`), AXTree Audit, Compliance Pack & Walkthrough Video

- **Strict Per-Request CSP Nonces (`src/proxy.ts`, `next.config.ts`, `src/app/layout.tsx`):**
  - Removed static `'unsafe-inline'` CSP from `next.config.ts`; `src/proxy.ts` generates a 128-bit Web Crypto nonce per HTML request and emits `script-src 'self' 'nonce-<n>' 'strict-dynamic'` and `style-src 'self' 'nonce-<n>'` (zero `'unsafe-inline'`, Prisma-free middleware preserved).
  - `/api/*` routes receive `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`.
  - `src/app/layout.tsx` opts into `export const dynamic = "force-dynamic"` + `await headers()` so `/_not-found` and all HTML routes receive fresh per-request nonces.
- **Verified Checks (Stage C):**
  - `npm run typecheck && npm run lint`: Exit `0`
  - `npx vitest run`: **`28` files / `145` tests passed** (`2.17s`), incl. proxy nonce rotation, zero `'unsafe-inline'`, and API `default-src 'none'` assertions
  - `npm run build:webpack`: Exit `0` (`/_not-found` dynamically rendered `ƒ`)
  - Playwright Chromium E2E (`verify_browser_e2e.py` under `hims_app` on `audit-staging`): `PASS` (`HIMS-2026-01355`, cleaned up cleanly) — verified distinct per-request CSP nonces, `0` `securitypolicyviolation` DOM events, `0` console/page/`5xx` errors, and CDP `Accessibility.getFullAXTree` landmark/name checks on `/login`, `/dashboard` (`1280px`), and open mobile drawer (`375px`).
- **Temporary Neon Branch Cleanup:** Deleted `restore-drill-inc2-20261219` (`br-aged-moon-avq1tk3q`, `pending_state: "storage_deleted"`). Frozen recovery point `pre-increment2-20261219` (`br-nameless-term-avvzptk9`) remains intact.
- **Enterprise Readiness Pack:** Added [docs/compliance/ENTERPRISE_READINESS_CHECKLIST.md](compliance/ENTERPRISE_READINESS_CHECKLIST.md).
- **Walkthrough Video Asset:** Recorded silent `1280×800` H.264 demo (`1m54s`, `2.08 MB`, `13` chapters with embedded `mov_text` English subtitles + `.srt` sidecar) against isolated `audit-staging` at [docs/walkthrough/himss-demo-walkthrough.mp4](walkthrough/himss-demo-walkthrough.mp4) and [docs/walkthrough/himss-demo-walkthrough.srt](walkthrough/himss-demo-walkthrough.srt); synthetic record `HIMS-2026-01357` cleaned up afterwards.
- **Stage C Deployment & CI Verification (`ec251d4`):**
  - **Vercel Production (`dpl_Lb1CvnjnQQsA9xYgY2khWSu2s2pG`):** `READY`.
  - **Live Production Probes (`https://himss-portal.vercel.app`):**
    - Two consecutive `GET /login` responses emitted distinct rotating per-request CSP nonces (`'strict-dynamic'`, zero `'unsafe-inline'`); live headless Chromium rendered full Tailwind styling with `csp_viol=[]` and `console_errs=[]`.
    - `GET /api/health` -> `200`, `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`, `db: "connected"`.
    - `GET /api/nonexistent` -> `404 application/json`; `POST /api/auth/login` (>4 KB) -> `413 PAYLOAD_TOO_LARGE`; cross-origin `POST /api/bills/x/refunds` -> `403 FORBIDDEN_ORIGIN`.
  - **GitHub Actions CI Run [`50376790883`](https://github.com/HarshkumarG007/HIMSS/actions/runs/50376790883) (`ec251d4`):** `pg-verify: success`, `browser-verify: success` (Linux Chromium CSP nonce + CDP AXTree green). `verify` failed strictly inside `actions/checkout@v4` due to transient GitHub runner outbound connectivity (`Failed to connect to github.com port 443 after 4 ms`); superseded by this verification-log push triggering a clean full CI re-run for pre-release tag **`v0.1.0-rc.1`**.

---

## 5. Phase 17 Step 2 — Multi-Tenant RLS Foundation (`feat/himss-2-clinical-foundation` · `himss2-dev` ONLY)

> **Isolation Note:** Zero changes were made to `main`, tag `v0.1.0-rc.1` (`06c03ca`), Vercel production, Neon `production` (`br-snowy-mountain-avv99u0g`), `audit-staging` (`br-wild-block-av7xfwnw`), or frozen backup `pre-increment2-20261219` (`br-nameless-term-avvzptk9`).

### Schema, Migration & Rollback Drill (`br-lucky-queen-avvzdh6e`, PG 18)
- **Migration:** `20261220000000_multi_tenant_rls_foundation` (`17` migrations total on `himss2-dev`): creates `Organization`, `Facility`, `Department`, `FacilityMembership`; deterministically backfills v0.1 synthetic data into `org_default` / `fac_default` / `dep_general` (removing implicit defaults before `NOT NULL`); replaces global uniques with tenant-scoped uniques (`Doctor[facilityId, userId]`, `Patient[organizationId, uhid]`, `Bill[facilityId, billNumber]`, `Ward[facilityId, name]`); enables `ENABLE` + `FORCE ROW LEVEL SECURITY` on all `19` tables; adds `AuditLog_tenant_or_anon_login` `CHECK`; provisions `4` narrow `SECURITY DEFINER` RPCs (`lookup_user_for_login`, `load_session_user_context`, `record_anonymous_login_failure`, `create_user_with_membership`) granted strictly to `hims_app`.
- **Empirical Schema-Drift Fix:** First deploy caught PostgreSQL truncating the 66-character index name `Patient_organizationId_facilityId_canonicalName_canonicalPhone_idx` at 63 bytes (`NAMEDATALEN - 1`); shortened cleanly to `Patient_org_fac_canon_name_phone_idx` across `prisma/schema.prisma`, `migration.sql`, `rollback-multi-tenant-rls.sql`, and `verify-pg-objects.ts`.
- **Rollback Drill (`prisma/sql/rollback-multi-tenant-rls.sql`):** Verified `ROLLBACK DRILL OK: {"tenantTablesLeft":0,"rlsTablesLeft":0,"patientTenantColsLeft":0,"canonIdxLeft":0,"restoredSingleTenantUniques":["Bill_billNumber_key","Doctor_userId_key","Patient_uhid_key","Ward_name_key"]}`, then cleanly re-deployed `20261220000000_multi_tenant_rls_foundation`.
- **Post-Re-Deploy Catalog & Drift Verification:**
  - `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`: **`No difference detected.`**
  - `npx tsx scripts/apply-privilege-separation.ts`: **`PRIVILEGES APPLIED`**.
  - `npm run verify:pg-objects`: **`PG_OBJECTS OK`** (`3` partial unique, `4` security/identity, `7` Gate 3 perf, `11` tenant unique/composite indexes, **`19` `ENABLE+FORCE RLS` tables with policies**, `2` payment idempotency indexes, `20` CHECK constraints, `21` sequences through `2035`, `8` `SECURITY DEFINER` helpers).
  - `npm run verify:privileges`: **`PRIVILEGES OK`** (`hims_app`: `20` operational/tenant tables, `6` append-only, `2` deletable, `21` USAGE-only sequences, `6` `SECURITY DEFINER` helpers, `0` `_prisma_migrations`; `hims_audit_reader`: `AuditLog` + `AuditExport` SELECT-only, `0` functions).

### Automated Verification Matrix (`38` Suites / `208` Tests + Browser E2E)
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors).
- **`npx vitest run`:** **`29` files / `149` tests passed** (`2.04s`), incl. new `tests/unit/tenant.test.ts` (`4` tests).
- **`tests/pg/tenant-rls.pg.test.ts` (real `hims_app` & `hims_audit_reader`):** **`8/8` passed** (`50.09s`) — unset GUC fail-closed (`0` rows / `42501`), invalid org ID deny, cross-tenant `SELECT` / `UPDATE` / `DELETE` deny, single-connection (`max: 1`) pool-reuse & rollback zero-leak, dual-facility doctor isolation + immediate `FacilityMembership` revocation, tenant-scoped `AuditLog`/`AuditExport`/`hims_audit_reader` + hidden anonymous `LOGIN_FAILED` + RPC insert, `create_user_with_membership` cross-tenant department rejection & duplicate-email isolation, and explicit owner `rolbypassrls = true` honesty check.
- **Remaining `8` Real PostgreSQL Suites on `himss2-dev`:**
  - First full `test:pg` run (`task-9449`): `54/59` passed (`privilege-separation` `6/6`, `audit-export` `1/1`, `gate3-dto-pagination` `3/3`, `tenant-rls` `8/8` green; `5` failures were test-only raw SQL inserts missing `NOT NULL` tenant columns, `1` inline actor missing tenant IDs, and `1` old index-name assertion).
  - Re-run of the `5` updated suites (`task-9484`): **`41/41` passed** (`payment-idempotency` `8/8`, `batch1-correctness` `5/5`, `e1-remediation` `17/17`, `gate2-concurrency` `8/8`, `increment2` `3/3`).
  - **Total verified PG matrix:** **`9/9` suites / `59/59` tests passed**.
- **Playwright Chromium E2E (`verify_browser_e2e.py` under `hims_app` on Neon PgBouncer `-pooler`):**
  - `PASS: Complete browser E2E, CSP nonce, AXTree, WCAG, responsive (375/768/1280), and Increment 2 refund flow succeeded (UHID=HIMS-2026-00121).`
  - Post-run cleanup: `[cleanup-browser-e2e] Cleaned 1 synthetic [PW-E2E] patient flow(s): HIMS-2026-00121`.
- **Post-E2E Consistency Checks on `himss2-dev` (`task-9499`):**
  - `npm run verify:invariants`: **`INVARIANTS OK: 5 occupied bed(s) == 5 active admission(s); 17 bill(s) and 96 AuditLog trigger hash(es) verified cleanly.`**
  - `npm run audit:verify:exports` (as `hims_audit_reader`, `EXPORT_ORG_ID=org_default`, `EXPORT_FACILITY_ID=fac_default`): **`AUDIT EXPORTS RECONCILED OK: verified 9 COMPLETE export checkpoint(s).`**

### Honest Multi-Tenant Boundaries
- **Neon Owner `BYPASSRLS`:** `neondb_owner` holds `rolbypassrls = true` on Neon PG 18; `FORCE ROW LEVEL SECURITY` confines `hims_app` and `hims_audit_reader` (`rolbypassrls = false`), NOT owner connections. Runtime must strictly connect as `hims_app`.
- **Deferred Hardening:** Global per-year `uhid`/`bill` sequences and `AuditLog.seq` (cross-tenant count visibility), and composite `(organizationId, facilityId, <fk>)` foreign keys (currently enforced in-tx under RLS).

---

## 6. Phase 17 Slice A — Facility Switcher & OPD Scheduling/Capacity Engine (`ADR-030` · `himss2-dev` ONLY)

> **Isolation Note:** Strictly on branch `feat/himss-2-clinical-foundation` and isolated Neon branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, PG 18). Zero changes to `main`, tag `v0.1.0-rc.1` (`06c03ca`), Vercel production, Neon `production`, `audit-staging`, or `pre-increment2-20261219`.

### Schema, Migration & Rollback Drill (`18` Migrations on `himss2-dev`)
- **Migration:** `20261221000000_opd_scheduling_capacity_foundation` (strictly additive — zero breaking changes to v0.1 `Appointment`, `Consultation`, `Billing`, or `IPD`):
  - Creates `5` enums (`RoomStatus`, `ResourceKind`, `ScheduleExceptionKind`, `SlotStatus`, `QueueSessionStatus`), nullable `Doctor.departmentId` FK (`ON DELETE SET NULL`), and `7` multi-tenant tables (`Room`, `Resource`, `PriorityPolicy`, `ScheduleTemplate`, `ScheduleException`, `SlotInstance`, `QueueSession`), all carrying `NOT NULL` `organizationId`/`facilityId` (no defaults) and `ENABLE` + `FORCE ROW LEVEL SECURITY`.
  - Adds SQL `CHECK` anti-oversell (`SlotInst_booked_no_oversell`) and quota-bound invariants, `2` partial unique indexes on `PriorityPolicy` (`uniq_priority_policy_fac_default`, `uniq_priority_policy_dept_active`), narrow `SECURITY DEFINER` RPC `public.list_user_facilities(text)` (granted strictly to `hims_app`), and idempotent default `PriorityPolicy` (`pp_default_fac`, `50/25/25`, `maxConsecutiveOnsite = 2`) for `org_default`/`fac_default`.
- **Rollback Drill (`prisma/sql/rollback-slice-a-scheduling.sql`):** Verified `SLICE A ROLLBACK DRILL OK: {"sliceATablesLeft":0,"rlsTablesRemaining":19,"doctorDeptColLeft":0,"listUserFacilitiesFnLeft":0,"sliceAEnumsLeft":0}`, then cleanly re-deployed `20261221000000_opd_scheduling_capacity_foundation`.
- **Post-Re-Deploy Catalog & Drift Verification:**
  - `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`: **`No difference detected.`**
  - `npx tsx scripts/apply-privilege-separation.ts`: **`PRIVILEGES APPLIED`**.
  - `npm run verify:pg-objects`: **`PG_OBJECTS OK`** (`3` partial unique, `4` security/identity, `7` Gate 3 perf, `25` tenant unique/composite indexes, **`26` `ENABLE+FORCE RLS` tables with policies**, `2` payment idempotency indexes, `45` CHECK constraints, `21` sequences through `2035`, `9` `SECURITY DEFINER` helpers).
  - `npm run verify:privileges`: **`PRIVILEGES OK`** (`hims_app`: `27` operational/tenant tables, `6` append-only, `2` deletable, `21` USAGE-only sequences, `7` `SECURITY DEFINER` helpers, `0` `_prisma_migrations`; `hims_audit_reader`: `AuditLog` + `AuditExport` SELECT-only, `0` functions).

### Automated Verification Matrix (`Slice A` + Regression Checks)
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings).
- **`npx vitest run`:** **`31` files / `157` tests passed** (`2.06s`), incl. new `tests/unit/timezone.test.ts` (`4` tests), `tests/unit/scheduling.test.ts` (`4` tests), and expanded **`64`-handler** `tests/integration/authz-matrix.test.ts` (`100%` filesystem parity across all `12` new Slice A API route files).
- **Real PostgreSQL (`himss2-dev` direct endpoint, `3/3` suites / `18/18` tests, `223.75s`):**
  - `tests/pg/privilege-separation.pg.test.ts`: **`6/6` passed** (`109.38s`).
  - `tests/pg/tenant-rls.pg.test.ts`: **`8/8` passed** (`49.68s`).
  - `tests/pg/slice-a-scheduling.pg.test.ts` (`scheduling-service.ts` executed as `hims_app` + owner invariants + `hims_audit_reader` denial): **`4/4` passed** (`63.74s`) — `list_user_facilities` + immediate membership revocation, concurrent double-run idempotent 14-day slot/session generation (`effectiveCapacity = min(template, room)`), `SlotInst_booked_no_oversell` `23514` + `409 CAPACITY_BELOW_BOOKED` + `LEAVE` closure preserving booked count, and RLS isolation across all `7` new tables + `42501` denial for `hims_audit_reader`.
  - _(Note: the other `6` unchanged v0.1 PG suites remain verified at `06af0d8` above and were not re-run during Slice A since `Appointment`, `Billing`, `Admission`, and `AuditLog` DDL were untouched.)_
- **Playwright Chromium E2E & Mobile Overflow Fix (`hims_app` on Neon PgBouncer `-pooler`):**
  - First run caught a real **`72px` horizontal overflow on `/dashboard` at `375px`** caused by the new facility badge in `src/components/AppShell.tsx`; fixed with compact mobile facility-code rendering (`sm:hidden` / `hidden sm:inline`), `min-w-0 flex-1` truncation, and `lg:inline-flex` demo badge.
  - Re-run after rebuild (`task-9734`):
    - `verify_browser_e2e.py`: **`PASS: Complete browser E2E, CSP nonce, AXTree, WCAG, responsive (375/768/1280), and Increment 2 refund flow succeeded (UHID=HIMS-2026-00123).`**
    - Focused Slice A `/scheduling` check: **`SLICE A SCHEDULING UI OK: 5 tabs, facility badge, desktop+mobile overflow=0, CSP=0, errors=0`**.
  - Post-run cleanup: `[cleanup-browser-e2e] Cleaned 1 synthetic [PW-E2E] patient flow(s): HIMS-2026-00123`.
- **Post-E2E Consistency Checks (`himss2-dev`, `task-9738`):**
  - `npm run verify:invariants`: **`INVARIANTS OK: 5 occupied bed(s) == 5 active admission(s); 17 bill(s) and 110 AuditLog trigger hash(es) verified cleanly.`**
  - `npm run audit:verify:exports` (as `hims_audit_reader`, `org_default` / `fac_default`): **`AUDIT EXPORTS RECONCILED OK: verified 10 COMPLETE export checkpoint(s).`**

---

## 7. Phase 17 Slice B — Atomic OPD Token Engine, Hybrid Priority Queue, Kiosk Auth & `ETag`/`304` (`ADR-030` · `himss2-dev` ONLY)

> **Isolation Note:** Strictly on branch `feat/himss-2-clinical-foundation` and isolated Neon branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, PG 18). Zero changes to `main`, tag `v0.1.0-rc.1` (`06c03ca`), Vercel production, Neon `production`, `audit-staging`, or `pre-increment2-20261219`.

### Schema, Migration & Rollback Drill (`19` Migrations on `himss2-dev`)
- **Migration:** `20261222000000_opd_token_queue_engine` (strictly additive & backward-compatible with v0.1):
  - Creates `5` enums (`AppointmentChannel`, `VisitType`, `QueueTokenStatus`, `QueuePriorityBand`, `QueueEventType`) and `3` multi-tenant `ENABLE` + `FORCE ROW LEVEL SECURITY` tables: `KioskDevice` (`SELECT/INSERT/UPDATE`), `QueueToken` (`SELECT/INSERT/UPDATE`), and strict append-only `QueueEvent` (`SELECT/INSERT` ONLY for `hims_app`).
  - Evolves `Appointment`: nullable `createdById` guarded by SQL `CHECK` `Appt_actor_provenance` (`RECEPTION` requires `createdById`, `KIOSK` requires `kioskDeviceId`, `REMOTE_GUEST` requires `guestRefHash`), `slotId`, `departmentId`, `channel`, `visitType`, `idempotencyKey`/`requestHash` pair `CHECK`, `uniq_active_patient_slot`, and scopes legacy `uniq_doctor_active_appointment_slot` to `WHERE "slotId" IS NULL` so multi-patient `SlotInstance` bookings coexist with 1:1 v0.1 bookings.
  - Provisions `3` narrow `SECURITY DEFINER` RPCs (`resolve_kiosk_device`, `resolve_queue_token_by_code`, `resolve_active_facility_by_code`) granted strictly to `hims_app` with pinned `search_path = public, pg_temp`.
- **Rollback Drill (`prisma/sql/rollback-slice-b-queue.sql`):** Verified `SLICE B ROLLBACK DRILL OK: {"sliceBTablesLeft":0,"rlsTablesRemaining":26,"apptNewColsLeft":0,"sliceBFnsLeft":0,"sliceBEnumsLeft":0,"createdByIdNullable":"NO"}`, then cleanly re-deployed `20261222000000_opd_token_queue_engine`.
- **Post-Re-Deploy Catalog & Drift Verification:**
  - `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`: **`No difference detected.`**
  - `npx tsx scripts/apply-privilege-separation.ts`: **`PRIVILEGES APPLIED`**.
  - `npm run verify:pg-objects`: **`PG_OBJECTS OK`** (`3` partial unique, `4` security/identity, `7` Gate 3 perf, `39` tenant unique/composite indexes, **`29` `ENABLE+FORCE RLS` tables with policies**, `2` payment idempotency indexes, `54` CHECK constraints, `21` sequences through `2035`, `12` `SECURITY DEFINER` helpers).
  - `npm run verify:privileges`: **`PRIVILEGES OK`** (`hims_app`: `30` operational/tenant tables, **`7` append-only** incl. `QueueEvent`, `2` deletable, `21` USAGE-only sequences, **`10` `SECURITY DEFINER` helpers**, `0` `_prisma_migrations`; `hims_audit_reader`: `AuditLog` + `AuditExport` SELECT-only, `0` functions).

### Automated Verification Matrix (`Slice B` + Concurrency & Regression Checks)
- **Hot-Slot Lock Optimization Caught by Real-PG Burst:** First `16`-way WAN burst hit one `P2028` interactive transaction timeout (`25440ms`) behind `FOR UPDATE`; resolved in `src/services/queue-service.ts` by pre-validating metadata outside the lock, replacing 2-RTT lock+fetch with single-RTT `SELECT ... FOR UPDATE`, fast-failing full slots before touching `QueueSession`/`Appointment`, and asserting all `13` rejections carry exact `{ statusCode: 409, code: "SLOT_FULL" }`. Burst latency dropped from **`32.19s` -> `18.32s`** with zero `P2028` errors.
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings).
- **`npx vitest run`:** **`32` files / `161` tests passed** (`2.22s`), incl. new `tests/unit/queue-policy.test.ts` (`4` tests) and expanded **`74`-handler** `tests/integration/authz-matrix.test.ts` (`100%` parity across all `9` new Slice B route files; `public/queue/[code]` & `public/display/[facilityCode]` explicitly allowlisted).
- **Real PostgreSQL (`himss2-dev` direct endpoint, `4/4` suites / `26/26` tests):**
  - `tests/pg/privilege-separation.pg.test.ts`: **`6/6` passed** (`109.36s`).
  - `tests/pg/tenant-rls.pg.test.ts`: **`8/8` passed** (`47.17s`).
  - `tests/pg/slice-b-queue.pg.test.ts` (`queue-service.ts` executed as **`hims_app`**): **`4/4` passed** (`164.41s`) — **`16`-way concurrent barrier burst for last `3` seats** (`3` wins, `13` exact `409 SLOT_FULL`, `0` oversells, `0` duplicate `tokenSeq`), idempotent replay + exact-once cancel release, anti-starvation `ONSITE -> ONSITE -> FOLLOW_UP -> ONSITE` + `ESCALATE` clinical-only override (`RECEPTION` `403`), zero-PII tracker & TV board, `KioskDevice` auth (`createdById = NULL`) + immediate revocation, RLS isolation, append-only `QueueEvent` `42501`, and `hims_audit_reader` `42501`.
  - `tests/pg/gate2-concurrency.pg.test.ts` (as `neondb_owner`, verifying scoped `uniq_doctor_active_appointment_slot` + `CC-01`..`CC-04` + triggers + last-admin races): **`8/8` passed** (`91.53s`).
- **Live HTTP Smoke Test (`hims_app` on Neon PgBouncer `-pooler`, `task-9901`):**
  - `GET /api/public/display/MAIN` -> **`200`** (`ETag: W/"q-fac_default-v0-2026-12-19"`, `Cache-Control: public, s-maxage=2, stale-while-revalidate=5`, zero PHI).
  - Repeat with `If-None-Match` -> **`304 Not Modified`**.
  - `GET /api/public/queue/nonexistentcode123456` -> **`404`**.
  - `POST /api/tokens/issue` unauthenticated -> **`401`**; invalid `x-kiosk-token` -> **`401`**.
- **Post-Run Consistency Checks (`himss2-dev`):**
  - `npm run verify:invariants`: **`INVARIANTS OK: 9 occupied bed(s) == 9 active admission(s); 29 bill(s) and 132 AuditLog trigger hash(es) verified cleanly.`**
  - `npm run audit:verify:exports` (as `hims_audit_reader`, `org_default` / `fac_default`): **`AUDIT EXPORTS RECONCILED OK: verified 10 COMPLETE export checkpoint(s).`**
- **Minor Note for Slice C:** `getPublicTokenTrackerByCode` issues `Promise.all` inside one `withTenantRead` tx, emitting a harmless `pg@8` deprecation warning for pipelined queries on a single `pg.Client`; serialize inside tx during Slice C polish before `pg@9`.

---

## 8. Phase 17 Slice C — Doctor & Reception Queue Command Centers + Kiosk Device Admin (`himss2-dev` ONLY)

> **Isolation Note:** Strictly UI, read-helper, and navigation layer on `feat/himss-2-clinical-foundation` — **zero DDL/migrations added** (`19` migrations remain current on `himss2-dev`). Zero changes to `main`, tag `v0.1.0-rc.1`, Vercel production, or Neon `production`.

### Implemented Changes
- **Query Serialization & Read API (`src/services/queue-service.ts`, `src/app/api/queue/sessions/route.ts`):**
  - Resolved the Slice B `pg@8` pipelining deprecation warning inside `getPublicTokenTrackerByCode` by serializing queries within `withTenantRead`.
  - Added `listQueueSessions` (`GET /api/queue/sessions?date=YYYY-MM-DD`, doctor-scoped for `DOCTOR`, facility-wide for `ADMIN`/`RECEPTION`) and exposed `issuedTokens` / `onHoldTokens` inside `getQueueSessionSnapshot` (preserving `!isDoctor ? { phone: true } : {}` privacy).
- **Queue Command Center (`src/components/QueueCommandCenter.tsx`, `src/app/(dashboard)/queue/page.tsx`):**
  - Role-aware 3-tab interface: `Queue Console` (`Now Serving`, `Call Next`, `Recall`, `Start Consult`, `Complete`, `Hold`, `Resume`, `No-Show`, `Cancel`, assisted `Check In`, and clinical-only `Escalate` dialog requiring >= 5-char reason), `Issue Token` (`ADMIN`/`RECEPTION`, per-attempt `crypto.randomUUID()` idempotency key, one-time opaque tracking link), and `Kiosk Devices` (`ADMIN` only, register revocable device showing `plainTokenOnce` once, revoke).
  - Smart **`ETag` / `304 Not Modified` polling** (`4s` active, paused automatically when `document.hidden === true` via `visibilitychange`).
  - Zero inline `style={{}}` (`ADR-028` strict CSP compatible); wired `/queue` into `src/proxy.ts`, `src/components/AppShell.tsx` (`Queue Center`), and `src/components/StatusBadge.tsx`.

### Verified Checks
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings; `/queue` and `/api/queue/sessions` built cleanly).
- **`npx vitest run`:** **`32` files / `161` tests passed** (`2.48s`), incl. expanded **`75`-handler** `tests/integration/authz-matrix.test.ts` (`100%` filesystem parity).
- **Playwright Chromium 3-Role Verification (`hims_app` on Neon `-pooler`, `task-9946`):**
  - **`SLICE C QUEUE UI OK: 3 roles RBAC verified, 375/768/1280 overflow=0, CSP=0, errors=0, 304_hits=0`** (`ADMIN` sees all `3` tabs; `RECEPTION` sees `Queue Console` + `Issue Token` with zero `Kiosk Devices` or `Escalate`; `DOCTOR` sees `Queue Console` only).
  - _Honest Note:_ `304_hits=0` in the empty default-facility UI run because no `QueueSession` existed for `2026-12-19` on `org_default`/`fac_default`; live HTTP `ETag`/`304` negotiation was proven in Slice B `task-9901` and full live E2E populated-queue polling will execute in Slice D alongside `/kiosk`, `/book`, `/queue/[code]`, and `/display/[facilityCode]`.

---

## 9. Phase 17 Slice D — Patient Access Ecosystem (`/kiosk`, `/book`, `/queue/[code]`, `/display/[facilityCode]` · `himss2-dev` ONLY)

> **Isolation Note:** Strictly on branch `feat/himss-2-clinical-foundation` and isolated Neon branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, PG 18). Zero changes to `main`, tag `v0.1.0-rc.1` (`06c03ca`), Vercel production, Neon `production`, `audit-staging`, or `pre-increment2-20261219`.

### Schema, Migration & Rollback Drill (`20` Migrations on `himss2-dev`)
- **Migration:** `20261223000000_slice_d_patient_access` (strictly additive):
  - Adds nullable `Facility.announcement` (Admin-editable TV banner), `QueueToken.accessCodeExpiresAt` (`slot.endAt + 24h` on issuance), `QueueToken.accessCodeRevokedAt`, and SQL `CHECK` `QueueTok_expiry_after_created`.
  - Updates `public.resolve_queue_token_by_code(text)` to deny revoked or expired QR access codes (`accessCodeRevokedAt IS NULL AND (accessCodeExpiresAt IS NULL OR accessCodeExpiresAt > CURRENT_TIMESTAMP)`).
- **Rollback Drill (`prisma/sql/rollback-slice-d-patient-access.sql`):** Verified `SLICE D ROLLBACK DRILL OK: {"colsLeft":0,"chkLeft":0}`, then cleanly re-deployed migration #20.
- **Catalog & Drift Verification:** `prisma migrate diff --exit-code`: **`No difference detected.`** · `PG_OBJECTS OK` (`29` `ENABLE+FORCE RLS`, **`55` CHECK constraints**, `12` `SECURITY DEFINER` helpers) · `PRIVILEGES OK` (`hims_app`: `30` tables, `7` append-only, `10` helpers; `hims_audit_reader`: `AuditLog` + `AuditExport` SELECT-only).

### Real Bugs Caught & Fixed During Slice D Verification
1. **`src/proxy.ts` `/queue/[code]` Redirect Bug:** Having `"/queue"` inside `PROTECTED_PREFIXES` caused `startsWith("/queue/")` to redirect public patients opening `/queue/[code]` to `/login`. Moved `"/queue"` to `PROTECTED_EXACT` and added regression test in `tests/unit/middleware-trace-safety.test.ts`.
2. **Demo OTP Fail-Closed Production Guard Verified:** Local `next start` (`NODE_ENV=production`) refused `POST /api/public/guest/otp` cleanly until `ENABLE_DEMO_VERIFICATION=true` was explicitly set.
3. **TOCTOU Hardening in `issueTokenForSlot`:** Joined `"Doctor"` inside the single-RTT `SELECT ... FROM "SlotInstance" s JOIN "Doctor" d ... FOR UPDATE OF s` lock to re-verify `doctor.active` atomically inside the write lock.
4. **Slice B `pg@8` Deprecation Warning Cleared:** `slice-b-queue.pg.test.ts` ran with zero pipelined-client deprecation warnings (`18.0s` 16-way burst).

### Verified Checks (`Slice D` + Populated `304` Proof)
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings; `/book`, `/kiosk`, `/queue/[code]`, `/display/[facilityCode]`, and `8` new API routes built cleanly).
- **`npx vitest run`:** **`33` files / `165` tests passed** (`2.27s`), incl. `tests/unit/patient-access.test.ts` (dependency-free ISO 18004 QR SVG finder/timing/dark-module checks, `en`/`hi` dictionary key parity, `DemoNoOpNotificationProvider`), `/queue` vs `/queue/[code]` proxy check, and **`83`-handler** `authz-matrix.test.ts` (`KIOSK_DEVICE` mode proves `/api/kiosk/*` returns `401` even with an active `ADMIN` staff cookie!).
- **Real PostgreSQL (`himss2-dev` direct endpoint as `hims_app`):**
  - `tests/pg/slice-b-queue.pg.test.ts`: **`4/4` passed** (`162.58s`, `16`-way burst `17.99s`, zero `DeprecationWarning`).
  - `tests/pg/slice-d-patient-access.pg.test.ts`: **`2/2` passed** (`83.29s`) — honeypot `400`, wrong OTP `401`, `REMOTE_GUEST` stays `ISSUED` (not `WAITING`), zero-PII confirmation, different-name phone collision **`409 STAFF_VERIFICATION_REQUIRED`** + persisted `SELF_SERVICE_DUPLICATE_FLAGGED` `AuditLog`, cross-facility kiosk check-in deny `404`, kiosk check-in -> `WAITING`, self-cancel exact-once release + double-cancel `409`, `QueueTok_expiry_after_created` `23514` rejection, legitimate QR expiry & revocation deny (`null` -> `404`), and TV announcement zero-PII.
- **Populated-Queue Playwright Chromium E2E (`hims_app` on Neon `-pooler`, `task-10091`):**
  - **`SLICE D E2E OK: /book, /kiosk, /queue/[code], /display zero-PII + Hindi + SVG QR + clear + CSP=0 + 304_hits={'display': 1, 'tracker': 2, 'queue': 1}`**.
  - Cleanup + post-run consistency: `SLICE D E2E CLEANUP OK` · **`INVARIANTS OK: 9 occupied bed(s) == 9 active admission(s); 29 bill(s) and 143 AuditLog trigger hash(es) verified cleanly.`** · **`AUDIT EXPORTS RECONCILED OK: verified 10 COMPLETE export checkpoint(s).`**
- **Operator Manual:** [docs/phase17/SLICE_D_PATIENT_ACCESS_MANUAL.md](phase17/SLICE_D_PATIENT_ACCESS_MANUAL.md).
- **Honest Production Gaps Remaining:** Paid TRAI-DLT SMS/OTP provider, CAPTCHA/Turnstile, physical kiosk lockdown/thermal-printer QA, native/clinical review of draft Hindi strings, and Slice E clinical safety foundation.

---

## 10. Phase 17 Slice E — OPD Clinical Safety Foundation, Patient 360°, Amendments, Merge & Waitlist (`himss2-dev`, PG 18.7)

> **Scope & Safety Boundary:** Verified strictly on isolated Git branch `feat/himss-2-clinical-foundation` and isolated Neon dev branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, synthetic data only). `main` (`06c03ca`), tag `v0.1.0-rc.1` (`083dea5`), Vercel production, Neon `production`, `audit-staging`, and `pre-increment2-20261219` remain untouched. Passing automated tests does **not** certify clinical safety or regulatory compliance — every clinical hazard remains `UNVALIDATED` pending practicing clinician sign-off.

### Deliverables & Key Hardening
- **`ADR-031`** appended to [docs/decisions.md](decisions.md) (deterministic screening only — zero AI/LLM diagnosis or automated dosing; non-erasable allergy override snapshot; valid UCUM units != clinical safety; non-destructive `Patient` merge; atomic waitlist delegating to `issueTokenForSlot`).
- **Additive Migration #21:** `20261224000000_slice_e_clinical_safety_waitlist` adds `4` enums (`AllergySeverity`, `AllergyStatus`, `VitalFlag`, `WaitlistStatus`), `Patient` merge lineage columns + `Patient_no_self_merge`, `Consultation` signing/allergy-ack columns + `Consult_allergy_ack_reason`, and `5` RLS-forced tables (`PatientAllergy`, `PatientVital`, `ConsultationAmendment`, `PatientMergeLog`, `WaitlistEntry`).
- **Defense-in-Depth Hardening Found During Verification:**
  1. Aligned `GET /api/patients/[id]/allergies` and `listPatientAllergies` to `consultations:read` (`ROLE_PERMISSIONS` single source of truth; `RECEPTION` denied `403` at RBAC gate).
  2. Guarded `acceptWaitlistOffer` finalization with `updateMany({ where: { id, status: "OFFERED" } })` to prevent duplicate `WAITLIST_ACCEPTED` audit logs on concurrent same-entry accept clicks.
  3. Added explicit `organizationId` + `facilityId` predicates across `clinical-safety-service.ts`, `waitlist-service.ts`, and Slice E queries in `consultation-service.ts` after `slice-e` test #6 caught reliance on RLS alone when invoked on an owner (`rolbypassrls = true`) connection.

### Verified Checks (`Slice E`)
- **Migration Parity, Privilege Separation & Rollback Drill (`himss2-dev` direct):**
  - `prisma migrate deploy` (`21` migrations) → `prisma migrate diff --exit-code` (**`No difference detected.`**).
  - `rollback-slice-e-clinical-safety.sql` drilled cleanly (`tablesLeft=0`, `colsLeft=0`, `enumsLeft=0`, `remainingRls=29`), then re-deployed cleanly.
  - `npm run verify:pg-objects`: **`PG_OBJECTS OK`** — `34` `ENABLE+FORCE RLS` tables, `72` `CHECK` constraints, `48` tenant unique/composite indexes, `21` sequences (`headroom through 2035`), `12` `SECURITY DEFINER` helpers.
  - `npm run verify:privileges`: **`PRIVILEGES OK`** — `hims_app` (`35` operational/tenant tables; `10` append-only incl. `PatientVital`, `ConsultationAmendment`, `PatientMergeLog`; `2` deletable; `21` `USAGE`-only sequences; `10` `SECURITY DEFINER` helpers; `0` `_prisma_migrations`) & `hims_audit_reader` (`AuditLog` + `AuditExport` `SELECT`-only, `0` functions).
- **`npm run typecheck && npm run lint && npx vitest run && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings; **`34` Vitest files / `170` tests passed**, incl. `tests/unit/clinical-safety.test.ts` and **`97`-handler** `authz-matrix.test.ts`).
- **Real PostgreSQL (`himss2-dev` direct, `20/20` passed):**
  - `tests/pg/slice-e-clinical-safety.pg.test.ts`: **`6/6` passed** (`109.5s`) — allergy `409 ALLERGY_CONFLICT_REQUIRES_ACK` + immutable `allergyConflictDetails` snapshot, UCUM vitals `23514` `CHECK` + `CRITICAL` flag + `42501` append-only, `ConsultationAmendment` cross-doctor `403` + `42501` append-only, non-destructive `Patient` merge + `409 PATIENT_MERGED` + `42501` `PatientMergeLog` + role-redacted Patient 360°, waitlist `FOLLOW_UP`-first + concurrent accept `1` win / `1` `409 SLOT_FULL` + expiry sweep, defense-in-depth tenant isolation + `hims_app` RLS zero cross-tenant rows + `hims_audit_reader` `42501` denied inserts.
  - `tests/pg/privilege-separation.pg.test.ts`: **`6/6` passed** (`109.7s`).
  - `tests/pg/tenant-rls.pg.test.ts`: **`8/8` passed** (`49.8s`).
- **Playwright Chromium E2E (`hims_app` on Neon `-pooler`):**
  - `verify_slice_e_ui.py`: **`SLICE E UI E2E OK`** — `ADMIN` Patient 360° live allergy + `CRITICAL` vital (`SpO2 88%`) + `/waitlist` enroll, `RECEPTION` clinical redaction verified + `/waitlist` access, `DOCTOR` `Waitlist` nav hidden + care-relationship Patient 360° verified (`phone`/`address` absent from `{ data: { patient } }`), `375/768/1280` overflow `0`, CSP violations `0`.
  - `tests/e2e/verify_browser_e2e.py`: **`PASS`** — full clinical/billing/refund/discharge/audit-export regression (`UHID=HIMS-2026-00139`).
  - Cleanup + post-run consistency: synthetic `[PW-SE]` & `[PW-E2E]` rows removed (`AuditLog` untouched); **`INVARIANTS OK: 9 occupied bed(s) == 9 active admission(s); 29 bill(s) and 175 AuditLog trigger hash(es) verified cleanly.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**
- **Operator Manuals Published (`docs/phase17/`):** [PATIENT_360_MANUAL.md](phase17/PATIENT_360_MANUAL.md), [CLINICAL_SAFETY_MANUAL.md](phase17/CLINICAL_SAFETY_MANUAL.md), [CONSULTATION_INTEGRITY_MANUAL.md](phase17/CONSULTATION_INTEGRITY_MANUAL.md), [PATIENT_IDENTITY_RECONCILIATION_MANUAL.md](phase17/PATIENT_IDENTITY_RECONCILIATION_MANUAL.md), [INTELLIGENT_WAITLIST_MANUAL.md](phase17/INTELLIGENT_WAITLIST_MANUAL.md).
- **Honest Remaining Pilot Gaps:** Practicing clinician validation of allergy synonym table & adult vital thresholds, automated cron for `POST /api/waitlist/expire`, real SMS/WhatsApp notification provider for waitlist offers, dedicated `ADMIN` unmerge API workflow, and manual `DOCTOR` care-relationship scoping review on direct `/api/patients/[id]/360`, `/allergies`, and `/vitals` endpoints.

---

## 11. Phase 17.1 — Clinical & Security Hardening (`himss2-dev`, PG 18.7)

> **Scope & Safety Boundary:** Verified strictly on isolated Git branch `feat/himss-2-clinical-foundation` and isolated Neon dev branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, synthetic data only). `main` (`06c03ca`), tag `v0.1.0-rc.1` (`083dea5`), Vercel production, Neon `production`, `audit-staging`, and `pre-increment2-20261219` remain untouched. Unpushed local development release — **NOT** clinical certification; every hazard in [CLINICAL_HAZARD_REGISTER.md](clinical/CLINICAL_HAZARD_REGISTER.md) remains **`UNVALIDATED`** pending practicing clinician sign-off.

### Hardening Deliverables Implemented
- **P0.1 Doctor Care-Relationship Authorization:** `assertDoctorPatientCareRelationship` enforced on `/api/patients/[id]/360`, `/allergies`, `/allergies/[allergyId]`, and `/vitals` (`404` if missing in facility; `403` if existing patient has no appointment/consultation/admission assigned to `actor.doctorId`).
- **P0.2 Replay-Proof Allergy Override & Interactive UI:** `computeAllergyConflictDigest` binds SHA-256 ack digests strictly to normalized `{ medicineName, dosage, frequency, duration }` and matched active allergies (`allergyId`, `allergen`, `reaction`, `code`, `severity`). Mismatched or replayed digests reject **`409 ALLERGY_ACK_STALE_OR_MISMATCH`**. Interactive `role="alert"` panel in `src/app/(dashboard)/consultations/page.tsx` starts unchecked, requires justification `>= 5` chars, and auto-clears on any prescription edit or appointment switch.
- **P0.3 `ADMIN`-Only Non-Destructive Unmerge:** Additive `PatientMergeLog.eventType` (`MERGE` | `UNMERGE`) plus post-merge clinical activity counters across both source and target UHIDs. Post-merge activity triggers **`409 UNMERGE_REQUIRES_CLINICAL_REVIEW`** unless explicitly reviewed with notes `>= 10` chars (backed by `MergeLog_review_notes` and `MergeLog_activity_nonneg` SQL `CHECK`s). All prior UHIDs, consultations, prescriptions, and `MERGE`/`UNMERGE` history remain intact.
- **P0.4 Waitlist Expiry Automation & Claim-First Notification Idempotency:** Additive `WaitlistEntry` retry/backoff/dead-letter columns (`expireAttempts`, `nextRetryAt`, `lastExpireError`, `deadLetteredAt`), RLS-forced `NotificationDelivery` table (`SELECT, INSERT, UPDATE` for `hims_app`, zero `DELETE`, zero `hims_audit_reader` grants), `SECURITY DEFINER list_active_facility_contexts()` helper, fail-closed `GET`/`POST /api/cron/waitlist-expire` (`503` without `CRON_SECRET`, `401` on invalid bearer token), `GET /api/waitlist/health` + UI health strip, `FOR UPDATE SKIP LOCKED` sweep decoupled from SMS status, and **claim-first** `dispatchIdempotentWaitlistNotification` (`INSERT ... ON CONFLICT ("facilityId", "idempotencyKey") DO NOTHING` before `provider.enqueue`, then CAS `WHERE status = 'PENDING'`).

### Verified Checks (`Phase 17.1`)
- **Migration #22, Parity, Privileges & Rollback Drill (`himss2-dev` direct):**
  - `20261225000000_phase17_1_hardening` deployed (`22` migrations) → `prisma migrate diff --exit-code` (**`No difference detected.`**).
  - `rollback-phase17-1-hardening.sql` drilled cleanly (`tablesLeft=0`, `colsLeft=0`, `fnsLeft=0`, `enumsLeft=0`, `remainingRls=34`; header warns to verify zero `UNMERGE` rows before rolling back a live DB), then re-deployed cleanly.
  - `npm run verify:pg-objects`: **`PG_OBJECTS OK`** — `35` `ENABLE+FORCE RLS` tables, `78` `CHECK` constraints (incl. `MergeLog_activity_nonneg`, `Waitlist_dead_letter_attempts`, `NotifDeliv_state_timestamps`), `50` tenant unique/composite indexes, `21` sequences, `13` `SECURITY DEFINER` helpers.
  - `npm run verify:privileges`: **`PRIVILEGES OK`** — `hims_app` (`36` operational/tenant tables; `10` append-only; `2` deletable; `21` `USAGE`-only sequences; `11` `SECURITY DEFINER` helpers; `0` `_prisma_migrations`) & `hims_audit_reader` (`AuditLog` + `AuditExport` `SELECT`-only, `0` functions).
- **`npm run typecheck && npm run lint && npx vitest run && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings; **`34/34` Vitest files / `171/171` tests passed**, incl. **`101`-handler** `authz-matrix.test.ts` with `CRON_SECRET` fail-closed mode, `accessibility.test.ts`, `security-routes.test.ts`, and `clinical-safety.test.ts`).
- **Real PostgreSQL (`himss2-dev` direct, `10/10` passed):**
  - `tests/pg/slice-e-clinical-safety.pg.test.ts`: **`6/6` passed** (`112.7s`, mandatory `conflictDigest`).
  - `tests/pg/phase17-1-hardening.pg.test.ts`: **`4/4` passed** (`107.1s`) — doctor unassigned/unlinked `403` + cross-tenant `404` on all 6 direct endpoints; replay-proof allergy ack `409 ALLERGY_ACK_STALE_OR_MISMATCH`; clean & post-merge-reviewed unmerge + `MergeLog_review_notes` / `MergeLog_activity_nonneg` `23514`; decoupled `NotificationDelivery` + concurrent `SKIP LOCKED` expiry (`sum === 1`) + concurrent claim-first notification idempotency (`1` claimed / `1` `SKIPPED_DUPLICATE`, `1` row) + `NotifDeliv_state_timestamps` / `Waitlist_dead_letter_attempts` `23514` + `list_active_facility_contexts()` / RLS / `hims_app` `DELETE` `42501` / `hims_audit_reader` `42501`.
- **Playwright Chromium E2E (`hims_app` on Neon `-pooler`):**
  - `verify_phase17_1_ui.py`: **`PHASE 17.1 UI E2E OK`** — `DOCTOR` direct cross-patient `/360`, `/allergies`, `/vitals` `403`; `/consultations` allergy override banner triggered, auto-cleared on dosage edit, saved on fresh confirm; `ADMIN` unmerge post-merge review gate; `RECEPTION` unmerge `403`; `/waitlist` health strip; `375/768/1280` overflow `0`; CSP/console/page/`5xx` `0`.
  - Post-E2E cleanup + consistency: `[PW-171]` removed (`AuditLog` untouched); **`INVARIANTS OK: 9 occupied bed(s) == 9 active admission(s); 29 bill(s) and 180 AuditLog trigger hash(es) verified cleanly.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**

### Still Open (External / Non-Code Before Pilot)
- **P1.5 Paid SMS/WhatsApp Infrastructure:** TRAI-DLT registration, templates, WhatsApp Business API, consent preferences, upstream provider idempotency, and failover (`NotificationDelivery` currently records `DEMO_NOOP`).
- **P0.6 Clinical Hazard Sign-Off:** Practicing clinician validation of allergy synonyms, conflict rules, adult vital thresholds, escalation workflows, and unmerge review criteria (`CLINICAL_HAZARD_REGISTER.md` stays `UNVALIDATED`).
- **External Scheduler Wiring:** `vercel.json` intentionally omitted so Hobby-plan previews do not fail `*/5 * * * *`; wire Vercel Pro cron or external scheduler calling `POST /api/cron/waitlist-expire` with `Authorization: Bearer <CRON_SECRET>`.
- **Crash-Window Note:** Claim-first dispatch prevents concurrent double-sends inside PostgreSQL; end-to-end exactly-once external SMS still requires forwarding `idempotencyKey` to a real provider and reconciling any `PENDING` row stranded by a process crash mid-call.

---

## 12. Phase 17.2 — Independent Security & Clinical-Pilot Readiness Audit (`himss2-dev`, PG 18.7)

> **Full Report:** [docs/audit/15_PHASE_17_2_INDEPENDENT_READINESS_AUDIT.md](audit/15_PHASE_17_2_INDEPENDENT_READINESS_AUDIT.md).  
> **Release Verdict:** **NOT PRODUCTION-READY — `UNVALIDATED` FOR REAL PATIENT PHI.** Verified strictly on `feat/himss-2-clinical-foundation` and isolated Neon `himss2-dev` (`br-lucky-queen-avvzdh6e`, synthetic data only). `main` (`06c03ca`), tag `v0.1.0-rc.1` (`083dea5`), Vercel production, Neon `production`, `audit-staging`, and `pre-increment2-20261219` remain untouched.

### Summary of Remediations & Observed Verification
- **Two fresh-context read-only adversarial audits** (Security & DB Auditor + Clinical & Queue Auditor) + live catalog inspection (`35` `ENABLE+FORCE RLS` tables, `0` unsafe roles, all `13` `SECURITY DEFINER` RPCs pinned to `search_path=public, pg_temp` with `PUBLIC` revoked) + `npm run audit:deps` (`critical=0`, `unallowlistedHigh=0`, `expiredAllowlist=0`, `allowlistedHigh=1`).
- **Additive Migration #23 (`20261226000000_phase17_2_audit_remediation`):** Hardened `create_user_with_membership` (active tenant `ADMIN` caller required), `list_user_facilities` (`app.current_user_id` bound + `d.active = true`), `resolve_active_facility_by_code` (fail-closed `0` rows on colliding normalized codes), `resolve_queue_token_by_code` (`Organization.active = true` + tenant-scoped joins), and embedded conditional `hims_app` grant for `list_active_facility_contexts()`.
- **High-Impact Code Hardening:** Merged-source allergy/med/vital/consultation visibility; `norm()` NFKC/zero-width/hyphen/Indian-variant + inorganic `sulfate` exclusion + `instructions`/`appointmentId` digest binding + `U07.1` ICD-10 + `DBP < 50` / mild hypothermia alerts; 11-table `unmergePatientRecord` review gate + chain blocking + `PATIENT_MERGED` guards across `appointment`/`admission`/`billing`/`patient`/`allergy`; `offerWaitlistVacancy` active-hold accounting + transactional outbox + `recoverAndRetryNotifications` stale-`PENDING` crash recovery + single-query `SKIP LOCKED` cron loop; `listKioskSlots` direct tenant query + advisory-locked guest booking cap + dept-scoped kiosk check-in; fail-closed proxy IP extraction + `ipEmailKey`-only `clearLoginFailures`; strict cross-batch `requireContiguousLinks: true` in `check-invariants.ts`, fail-closed `prevAnchor` in `verify-audit-exports.ts`, `timingSafeEqual` HMAC, and `CLINICAL_HAZARD_REGISTER.md` code reconciliation (all 7 hazards remain **`UNVALIDATED`**).
- **Static & Unit Checks:** `npm run typecheck && npm run lint && npm run build:webpack` exit `0`; **`34/34` Vitest files / `172/172` tests passed** (`2.32s`).
- **Database Checks (`himss2-dev` direct):** `prisma migrate diff --exit-code` **`No difference detected.`** · `PG_OBJECTS OK` (`35` RLS, `78` CHECKs, `50` tenant indexes, `13` helpers) · `PRIVILEGES OK` (`36` tables, `11` `hims_app` helpers) · strict **`INVARIANTS OK`** (`9` beds == `9` admissions, `29` bills, `180` contiguous `AuditLog` hashes) · fail-closed **`AUDIT EXPORTS RECONCILED OK`** (`11` `COMPLETE` checkpoints).
- **Real PostgreSQL Regression (`himss2-dev` direct, `27/27` passed across 6 suites):** `phase17-2-audit` **`3/3`**, `phase17-1-hardening` **`4/4`**, `slice-e-clinical-safety` **`6/6`**, `slice-d-patient-access` **`2/2`**, `slice-a-scheduling` **`4/4`**, `tenant-rls` **`8/8`**.
- **Open Pre-Pilot Gates:** Real DB-backed OTP + paid TRAI-DLT SMS/WhatsApp provider, single-tx `acceptWaitlistOffer` + queue/consultation sync, external scheduler + Turnstile/WAF + `PHONE_HASH_SECRET`, `APP_ORIGIN` + `COOKIE_SECURE` defaults + cross-org `updateUser` RPC, v2 audit hash preimage + append-only clinical triggers, external human pentest, clinician hazard sign-off, and staging pilot simulation.

---

## 13. Phase 17.3-A — Transactional Integrity Closure (`himss2-dev`, PG 18.7)

> **Scope & Safety Boundary:** Verified strictly on isolated Git branch `feat/himss-2-clinical-foundation` (baseline `de146c8`) and isolated Neon dev branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, synthetic data only). `main` (`06c03ca`), tag `v0.1.0-rc.1` (`083dea5`), Vercel production, Neon `production`, `audit-staging`, and `pre-increment2-20261219` remain untouched. Unpushed local development release — zero schema migrations added; **NOT** clinical certification; all 7 hazards in [CLINICAL_HAZARD_REGISTER.md](clinical/CLINICAL_HAZARD_REGISTER.md) remain **`UNVALIDATED`**.

### Deliverables Implemented
- **Single-Transaction `acceptWaitlistOffer` (`issueTokenForSlotInTx`):** Extracted canonical `issueTokenForSlotInTx`, `mapQueueUniqueError`, and exported `withRetryableQueueTx` from `src/services/queue-service.ts`. Refactored `acceptWaitlistOffer` (`src/services/waitlist-service.ts`) from 3 split transactions into **1** `withTenantTransaction` enforcing canonical lock order (`SlotInstance -> WaitlistEntry -> QueueSession -> Appointment/QueueToken`), committing `EXPIRED` + `WAITLIST_OFFER_EXPIRED` before throwing `409 WAITLIST_OFFER_EXPIRED`, rolling back atomically on any fault (including fresh `QueueSession` creation), handling `offeredSlotId` change retries, and mapping `Waitlist_acceptedApptId_key` `P2002` to `409 WAITLIST_ALREADY_LINKED`.
- **Atomic Consultation & Queue Completion (`completeQueueTokenInTx`):** Extracted shared `completeQueueTokenInTx` in `src/services/queue-service.ts`, used by both `transitionQueueToken("COMPLETE")` and `saveConsultation` (`src/services/consultation-service.ts`). `saveConsultation` now locks `QueueSession -> Appointment -> QueueToken` (when queued), rejects `CANCELLED`/`NO_SHOW` tokens (`409 QUEUE_TOKEN_FINALIZED`), and atomically marks `QueueToken.COMPLETED`, clears `QueueSession.currentTokenId`, bumps `QueueSession.version`, smooths `avgConsultSeconds` (when `consultStartedAt` is present and elapsed is `60–7200s`), appends `QueueEvent` (`COMPLETED`, `metadata.syncedFromConsultation = true`), and records `queueTokenId` / `queueSyncedFromStatus` in `AuditLog`.
- **Defense-in-Depth Fix Found During Regression:** Added explicit `organizationId` + `facilityId` predicates to `queueSession.findMany` and `queueToken.findMany` in `getPublicFacilityDisplayBoard` (`src/services/queue-service.ts`) after `slice-b-queue.pg.test.ts` caught `org_default` sorting ahead of `facACode` under `neondb_owner` (`rolbypassrls = true`).
- **Lock Hierarchy Documentation:** Updated canonical lock hierarchy comment in `src/lib/db-locks.ts`.

### Observed Verification Evidence (`Phase 17.3-A`)
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings).
- **`npx vitest run`:** **`35/35` files, `174/174` tests passed** (`2.44s`), including new `tests/unit/phase17-3a-transactional.test.ts` (`2/2` proving single `withTenantTransaction` + fault rollback propagation for both `acceptWaitlistOffer` and `saveConsultation`).
- **Real PostgreSQL (`himss2-dev` direct, `19/19` passed across 5 suites):**
  - `tests/pg/phase17-3a-transactions.pg.test.ts`: **`2/2`** (`130.6s`) — fresh-`QueueSession` accept, expiry persistence (`409 WAITLIST_OFFER_EXPIRED`, `0` appointments/sessions), 2x concurrent `acceptWaitlistOffer` (`1` win / `1` `409 SLOT_FULL`), `Waitlist_acceptedApptId_key` rollback (`409 WAITLIST_ALREADY_LINKED`), accept-vs-cancel barrier race, allergy-conflict rollback (`IN_CONSULTATION` + `currentTokenId` preserved), consultation+queue atomic sync, `saveConsultation`-vs-`COMPLETE` race (`1` win, `1` `COMPLETED` event), and `saveConsultation`-vs-`CANCEL` race (zero deadlocks, consistent seat release/consumption).
  - `tests/pg/slice-e-clinical-safety.pg.test.ts`: **`6/6`** (`111.3s`).
  - `tests/pg/slice-b-queue.pg.test.ts`: **`4/4`** (`167.3s`, post tenant-predicate fix).
  - `tests/pg/phase17-1-hardening.pg.test.ts`: **`4/4`** (`115.4s`).
  - `tests/pg/phase17-2-audit.pg.test.ts`: **`3/3`** (`57.1s`).
- **Post-Test Invariants (`himss2-dev` direct):** **`INVARIANTS OK: 9 occupied bed(s) == 9 active admission(s); 29 bill(s) and 180 AuditLog trigger hash(es) verified cleanly.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**

### Remaining Phase 17.3 Slices & Follow-Up Observations
- Slices **17.3-B** (Audit Integrity v2), **17.3-C** (Identity & Authorization / `PATIENT_MERGED` `FOR SHARE` locking + cross-org `updateUser`), **17.3-D** (Production Auth / DB-backed OTP + `APP_ORIGIN` + `COOKIE_SECURE`), and **17.3-E** (Independent Release Verification) remain pending, plus external human pentest / clinician hazard sign-off.
- Follow-up observation: `updateAppointmentStatus(..., "CANCELLED")` (`src/services/appointment-service.ts`) was kept untouched in 17.3-A scope and does not currently release linked `QueueToken` / `SlotInstance` capacity when called on queued appointments; track in 17.3-C or 17.3-E.

---

## 14. Phase 17.3-B — Audit Integrity v2 (`himss2-dev`, PG 18.7)

> **Scope & Safety Boundary:** Verified strictly on isolated Git branch `feat/himss-2-clinical-foundation` (baseline `bcc9cca`) and isolated Neon dev branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, synthetic data only). `main` (`06c03ca`), tag `v0.1.0-rc.1` (`083dea5`), Vercel production, Neon `production`, `audit-staging`, and `pre-increment2-20261219` remain untouched. Unpushed local development release — **NOT** clinical certification; all 7 hazards in [CLINICAL_HAZARD_REGISTER.md](clinical/CLINICAL_HAZARD_REGISTER.md) remain **`UNVALIDATED`**.

### Versioning & Compatibility Strategy (Zero Historical Invalidation)
- **Additive Migration #24 (`20261227000000_phase17_3b_audit_integrity_v2`):** Adds `AuditLog.hashVersion` (`DEFAULT 1`), `AuditExport.hashVersion` (`DEFAULT 1`), and `AuditChainState.highWaterSeq` (initialized monotonically to `GREATEST(lastSeq, MAX(seq), AuditLog_seq_seq)` = `725` on `himss2-dev`, preserving non-reused seq headroom from earlier test cleanups). All `180` historical `v1` rows and all `11` historical `COMPLETE` `AuditExport` checkpoints remain untouched and verify cleanly under `HIMSS-AUDIT-RECORD-v1` / schema `1.0.0`.
- **Tenant-Bound `HIMSS-AUDIT-RECORD-v2`:** `public.audit_log_seal_chain()` forces `NEW."hashVersion" := 2`, binds `organizationId` and `facilityId` into the canonical JSON payload (`COLLATE "C"` matching JS `Object.keys().sort()`), links `prevHash` seamlessly from the prior `v1` tip, and enforces non-rewinding `AuditChainState.highWaterSeq` + forward-only `AuditLog_seq_seq`. `src/lib/audit-export.ts`, `dashboard-service.ts`, `scripts/export-audit-logs.ts`, and `scripts/verify-audit-exports.ts` emit `schemaVersion: "2.0.0"` / `hashVersion: 2` for new exports while reconciling historical `v1` checkpoints, rejecting `v2 -> v1` downgrades, rejecting `seq` reuse/regression, and rejecting mixed `v1` records inside `v2` manifests.
- **Sequence Rewind & Purge Hardening:** Added `trg_audit_chain_state_guard` on `AuditChainState` (blocks `DELETE` and `highWaterSeq` rewind even for `neondb_owner`). Hardened `public.audit_log_purge_sync()` with `FOR UPDATE` on `AuditChainState`, monotonic `highWaterSeq` preservation, `REFERENCING OLD TABLE AS deleted_rows` blocking deletion of **any** row `<= COMPLETE AuditExport.lastSeq` (including `seq = 1`), genesis-head `prevHash = '000...'` check, and `LAG("recordHash")` middle-row deletion check. *(Catch during testing: initial `LAG()` + tail-only check missed deleting genesis head `seq = 1` on `himss2-dev`; upgraded to transition table + head check and restored exact hash-matched `seq = 1` on `himss2-dev` only.)*
- **Append-Only Clinical/Payment/Merge Ledgers:** Attached `BEFORE UPDATE OR DELETE` `public.prevent_append_only_mutation()` triggers to all `9` remaining append-only tables (`AuditExport`, `Consultation`, `PrescriptionItem`, `ConsultationAmendment`, `PatientVital`, `PatientMergeLog`, `Payment`, `Discharge`, `QueueEvent`) — unconditionally rejecting `UPDATE` even for `neondb_owner` with `hims.allow_audit_purge = 'on'`, and rejecting `DELETE` unless owner/superuser sets `hims.allow_audit_purge = 'on'`. *(Honest boundary: table-owner DDL such as `ALTER TABLE ... DISABLE TRIGGER` remains an out-of-band cloud-IAM control.)*
- **Strict Invariants (`scripts/check-invariants.ts` & `scripts/verify-pg-objects.ts`):** Extended with v1/v2 audit parity, zero downgrade, `AuditChainState` & `AuditLog_seq_seq >= highWaterSeq`, full `AuditExport` checkpoint reconciliation (tenant-keyed `byLastSeq`), `SlotInstance`/`QueueToken`/`QueueSession`/`WaitlistEntry`/`NotificationDelivery`/`Patient`-merge & cross-tenant FK consistency, `35` `ENABLE+FORCE RLS` tables, `13` enabled triggers, and zero `hims_app` mutation grants across all `10` append-only tables.
- **Rollback Reference:** `prisma/sql/rollback-phase17-3b-audit-integrity-v2.sql` (refuses rollback if any `hashVersion = 2` row exists; drilled cleanly twice on `himss2-dev` before re-applying #24).

### Observed Verification Evidence (`Phase 17.3-B`)
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings).
- **`npx vitest run`:** **`36/36` files, `176/176` tests passed** (`2.95s`), including new `tests/unit/phase17-3b-audit-v2.test.ts` (`2/2` covering v1 preservation, v2 tenant binding, `v2 -> v1` downgrade rejection, `seq` reuse rejection, `1.0.0`/`2.0.0` bundles, and mixed-version rejection).
- **Migration #24, Rollback & Catalogs (`himss2-dev` direct):** `prisma migrate deploy` + rollback drill + re-apply exit `0`; `prisma migrate diff --exit-code` **`No difference detected.`**; `PG_OBJECTS OK` (`81` CHECKs, `15` pinned DB functions, `13` immutability/chain triggers, `10` append-only grant checks, Audit v2 columns); `PRIVILEGES OK` (`hims_app` `36` tables / `10` append-only / `21` `USAGE`-only sequences / `11` helpers; `hims_audit_reader` `SELECT`-only on `AuditLog` + `AuditExport`, `0` functions).
- **Real PostgreSQL (`himss2-dev` direct, `21/21` passed across 6 suites):**
  - `tests/pg/phase17-3b-audit-v2.pg.test.ts`: **`3/3`** (`91.9s`) — `428C9` explicit `seq` block + `hashVersion = 2` & hash spoofing overwrite + offline `v2` export tamper rejection; `AuditChainState` delete/rewind block + exported/head/middle delete blocks + tail purge preserving `highWaterSeq` + 8-way concurrent `hims_app` v2 chain; owner `UPDATE` & plain `DELETE` rejected on all `9` ledgers + `hims_app` `DELETE` & `hims_audit_reader` RPC denials.
  - `tests/pg/slice-e-clinical-safety.pg.test.ts`: **`6/6`** (`106.8s`).
  - `tests/pg/privilege-separation.pg.test.ts`: **`6/6`** (`105.3s`).
  - `tests/pg/phase17-3a-transactions.pg.test.ts`: **`2/2`** (`130.0s`).
  - `tests/pg/increment2.pg.test.ts`: **`3/3`** (`53.7s`, incl. aborted-tx zero-gap continuity).
  - `tests/pg/audit-export.pg.test.ts`: **`1/1`** (`23.3s`, live `hims_audit_reader` CLI v2 export + offline verification + incremental chain).
- **Post-Test Invariants (`himss2-dev` direct):** **`INVARIANTS OK: 9 occupied bed(s) == 9 active admission(s); 29 bill(s); 180 AuditLog hash(es) (v1=180, v2=0, hwm=794); 11 COMPLETE AuditExport checkpoint(s); 35 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**

### Remaining Phase 17.3 Slices
- Slices **17.3-C** (Identity & Authorization: `PATIENT_MERGED` `FOR SHARE` locking + cross-org `updateUser` + `updateAppointmentStatus` cancel sync), **17.3-D** (Production Auth: DB-backed OTP + `APP_ORIGIN` + `COOKIE_SECURE` + real SMS/WhatsApp), and **17.3-E** (Independent Release Verification) remain pending, plus external human pentest and clinician hazard sign-off.

---

## 15. Phase 17.3-C — Identity & Authorization (`himss2-dev`, PG 18.7)

> **Scope & Safety Boundary:** Verified strictly on isolated Git branch `feat/himss-2-clinical-foundation` (baseline `fe65fe4`) and isolated Neon dev branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, synthetic data only). `main` (`06c03ca`), tag `v0.1.0-rc.1` (`083dea5`), Vercel production, Neon `production`, `audit-staging`, and `pre-increment2-20261219` remain untouched. Unpushed local development release — **NOT** clinical certification; all 7 hazards in [CLINICAL_HAZARD_REGISTER.md](clinical/CLINICAL_HAZARD_REGISTER.md) remain **`UNVALIDATED`**.

### Deliverables Implemented
- **`FOR SHARE` `PATIENT_MERGED` Concurrency Protection:** Added tenant-scoped `lockPatientForShare(tx, tenant, patientId)` in `src/lib/db-locks.ts` (and updated lock hierarchy docs). Enforced before `mergedIntoPatientId` checks across `createAppointment`, `issueTokenForSlotInTx`, `saveConsultation`, `createWaitlistEntry`, `offerWaitlistVacancy`, `recordPatientAllergy`, `updatePatientAllergyStatus`, `recordPatientVitals`, `createAdmission`, `createBill`, and `matchOrCreatePatient` (`patient-access-service.ts`, which now also tenant-scopes `exact`/`samePhone` and resolves single-hop merged exact matches to their active primary record under sorted `FOR SHARE` locks).
- **Cross-Organization `updateUser` Authorization (Migration #25):** Added `20261228000000_phase17_3c_cross_org_user_check` (and dev-drill `rollback-phase17-3c-cross-org-user-check.sql`) introducing `public.user_has_other_org_membership(p_target_user_id text)` (`SECURITY DEFINER`, `search_path=public, pg_temp`, `EXECUTE` granted strictly to `hims_app`, revoked from `PUBLIC` & `hims_audit_reader`). Requires active tenant `ADMIN` caller AND target user membership in the caller's active `(org, facility)` (`42501` otherwise) and returns boolean-only (zero cross-tenant PII/IDs). Updated `updateUser` (`src/services/user-service.ts`) to reject global password resets (`403`), leave global `User.name`/`role`/`active`/`passwordHash` untouched for multi-org users, and scope role/active changes strictly to the active facility's `FacilityMembership` (with per-facility last-`ADMIN` floor).
- **Atomic Appointment Cancellation Sync (`cancelQueueTokenInTx`):** Extracted shared `cancelQueueTokenInTx` in `src/services/queue-service.ts`, reused by both `transitionQueueToken("CANCEL" | "NO_SHOW")` and `updateAppointmentStatus(..., "CANCELLED")` (`src/services/appointment-service.ts`). Locks `SlotInstance -> QueueSession -> Appointment -> QueueToken` (when cancelling queued appointments), releases slot quota exact-once (`releasedAt IS NULL`), clears `QueueSession.currentTokenId`, bumps `QueueSession.version`, rejects cancellation while `IN_CONSULTATION` (`422 INVALID_TOKEN_TRANSITION`) or `COMPLETED` (`409 INVALID_STATUS_TRANSITION`), appends `QueueEvent` (`metadata.syncedFromAppointment = true`), and records v2-chained `APPOINTMENT_CANCELLED` `AuditLog`.
- **Test Hygiene Alignment:** Updated `tests/integration/concurrency-locks.test.ts` (`NOWAIT` mock after `lockPatientForShare`) and `tests/pg/tenant-rls.pg.test.ts` (`afterAll` deletes `AuditExport` before single-statement `AuditLog` tail purge, satisfying Phase 17.3-B's exported-range guard).

### Observed Verification Evidence (`Phase 17.3-C`)
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings).
- **`npx vitest run`:** **`36/36` files, `176/176` tests passed** (`2.34s`, incl. `101`-handler `authz-matrix.test.ts`).
- **Migration #25, Rollback & Catalogs (`himss2-dev` direct):** `prisma migrate deploy` + rollback drill + re-apply exit `0`; `prisma migrate diff --exit-code` **`No difference detected.`**; `PG_OBJECTS OK` (`16` pinned DB functions, `35` forced-RLS tables, `81` CHECKs, `13` triggers, `10` append-only grant checks); `PRIVILEGES OK` (`12` `SECURITY DEFINER` helpers granted strictly to `hims_app`, `0` to `hims_audit_reader`).
- **Real PostgreSQL (`himss2-dev` direct, `24/24` passed across 6 suites):**
  - `tests/pg/phase17-3c-identity-auth.pg.test.ts`: **`3/3`** (`113.5s`) — merge-vs-appointment & merge-vs-token `FOR SHARE` barrier races (`409 PATIENT_MERGED` / consistent end state); `RECEPTION`/`DOCTOR`/foreign-ID/`hims_audit_reader` `42501` RPC denials, Org A `ADMIN` multi-org password `403`, facility-only `FacilityMembership` update preserving global `User` & Org B `ADMIN`; queued cancel sync, idempotent double cancel, cancel-vs-`saveConsultation` race, cancel-vs-queue-`CANCEL` exact-once release, and `IN_CONSULTATION` `422` rollback.
  - `tests/pg/tenant-rls.pg.test.ts`: **`8/8`** (`46.8s`).
  - `tests/pg/slice-d-patient-access.pg.test.ts`: **`2/2`** (`85.0s`).
  - `tests/pg/slice-e-clinical-safety.pg.test.ts`: **`6/6`** (`124.1s`).
  - `tests/pg/phase17-3a-transactions.pg.test.ts`: **`2/2`** (`142.8s`).
  - `tests/pg/phase17-3b-audit-v2.pg.test.ts`: **`3/3`** (`92.7s`).
- **Post-Test Invariants (`himss2-dev` direct):** **`INVARIANTS OK: 9 occupied bed(s) == 9 active admission(s); 29 bill(s); 180 AuditLog hash(es) (v1=180, v2=0, hwm=885); 11 COMPLETE AuditExport checkpoint(s); 35 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**

### Remaining Phase 17.3 Slices
- Slices **17.3-D** (Production Auth: DB-backed OTP challenge binding, explicit `APP_ORIGIN` allowlist, default `COOKIE_SECURE=true`, real SMS/WhatsApp provider) and **17.3-E** (Independent Release Verification) remain pending, plus external human pentest and clinician hazard sign-off.

---

## 16. Phase 17.3-D — Production Authentication (`himss2-dev`, PG 18.7)

> **Scope & Safety Boundary:** Verified strictly on isolated Git branch `feat/himss-2-clinical-foundation` (baseline `e85eee5`) and isolated Neon dev branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, synthetic data only). `main` (`06c03ca`), tag `v0.1.0-rc.1` (`083dea5`), Vercel production, Neon `production`, `audit-staging`, and `pre-increment2-20261219` remain untouched. Unpushed local development release — **passing stub/mock provider tests does NOT prove production authentication readiness.** Real TRAI-DLT SMS/WhatsApp credentials, live carrier delivery verification, external human pentest, and practicing clinician sign-off on all 7 hazards in [CLINICAL_HAZARD_REGISTER.md](clinical/CLINICAL_HAZARD_REGISTER.md) (all still **`UNVALIDATED`**) remain mandatory separate release gates.

### Deliverables Implemented
- **DB-Backed OTP Challenge Binding (Migration #26):** Added `20261229000000_phase17_3d_otp_consent_hardening` (plus dev-drill `prisma/sql/rollback-phase17-3d-otp-consent-hardening.sql`) introducing `OtpPurpose` (`GUEST_BOOKING`, `STAFF_MFA`, `PASSWORD_RESET`), forced-RLS `OtpChallenge` (`OtpChal_attempts_bounds`, `OtpChal_expiry_after_created`, `OtpChal_hash_hex`, `OtpChal_single_terminal`), forced-RLS `NotificationConsent` (`NotifConsent_channel_valid`, `NotifConsent_hash_hex`, `NotifConsent_state_timestamps`), and 3 nullable `NotificationDelivery` tracking columns (`externalMessageId`, `dltTemplateId`, `reconciledAt` + `NotifDeliv_org_fac_ext_idx`). `src/lib/otp-crypto.ts` generates CSPRNG 6-digit codes via `crypto.randomInt` and HMAC-binds hashes to `(challengeId, phoneHash, purpose, subjectUserId, code)`. `src/services/otp-service.ts` supersedes prior active challenges, invalidates on dispatch error, serializes verification via `SELECT ... FOR UPDATE`, **commits failed `attempts += 1` / exhaustion before throwing `401`**, and enforces atomic single-use `consumedAt`. Removed the hardcoded `"000000"` demo verification bypass permanently (`DevOnlyStubVerificationProvider` throws `503 OTP_PROVIDER_NOT_CONFIGURED` in `NODE_ENV=production` regardless of `ENABLE_DEMO_VERIFICATION`).
- **Origin & Cookie Hardening:** Updated `src/proxy.ts` with explicit comma-separated `APP_ORIGIN` allowlist (`scheme + host + port`), `Origin: null` rejection, untrusted `x-forwarded-host`/`x-forwarded-proto` ignored unless `VERCEL=1` / `TRUST_PROXY_PLATFORM=vercel` / `TRUST_X_FORWARDED_HOST=true`, and optional `REQUIRE_ORIGIN_HEADER=true`. Updated `src/lib/session-token.ts` so `isSecureSessionRequest` defaults `true` in `NODE_ENV=production` (unless `COOKIE_SECURE=false`) and `readSessionCookieToken` refuses unprefixed `hims_session` shadow cookies in secure production mode.
- **TRAI-DLT SMS / WhatsApp Adapter Contracts & Consent:** Added `TraiDltOtpVerificationProvider` (`src/lib/verification-provider.ts`), `TraiDltSmsAdapter`, `WhatsAppBusinessAdapter`, `CompositeNotificationProvider` with `Idempotency-Key` propagation and `reconcileStatus?` (`src/lib/notification-provider.ts`), consent gate `src/services/notification-consent-service.ts` (`recordNotificationConsent`, `hasActiveNotificationConsent`, `enqueueWithConsent`), and `reconcileExternalNotificationDeliveries` in `src/services/waitlist-service.ts`. Wired `patient-access-service.ts`, `validators/patient-access.ts`, `RemoteBookingFlow.tsx`, and EN/HI `i18n/patient-access.ts` (`"000000"` copy removed; accessible `smsConsent` checkbox added).
- **Test Cleanup Alignment:** Updated `tests/unit/queue-policy.test.ts` (renamed `DevOnlyStubVerificationProvider` transport-only assertion), `tests/pg/slice-d-patient-access.pg.test.ts` (added `notificationDelivery.deleteMany` before `Organization`/`Facility` teardown for `smsConsent: true` bookings), plus new `tests/unit/phase17-3d-auth-providers.test.ts` and `tests/pg/phase17-3d-otp-consent.pg.test.ts`.

### Observed Verification Evidence (`Phase 17.3-D`)
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings).
- **`npx vitest run`:** **`37/37` files, `180/180` tests passed** (`3.16s`).
- **Migration #26, Rollback & Catalogs (`himss2-dev` direct):** `prisma migrate deploy` + rollback drill + re-apply exit `0`; `prisma migrate diff --exit-code` **`No difference detected.`**; `PG_OBJECTS OK` (**`37 ENABLE+FORCE RLS tables`**, `88` CHECKs, `16` pinned DB functions, `13` triggers, `10` append-only grant checks); `PRIVILEGES OK` (`hims_app` **`38` operational/tenant tables**, `10` append-only, `21` `USAGE`-only sequences, `12` helpers, `0` `_prisma_migrations`; `hims_audit_reader` `AuditLog` + `AuditExport` `SELECT`-only, `0` functions).
- **Real PostgreSQL (`himss2-dev` direct, `25/25` passed across 6 suites, `515.93s`):**
  - `tests/pg/phase17-3d-otp-consent.pg.test.ts`: **`3/3`** (`57.6s`) — non-plaintext HMAC `codeHash`, cross-tenant RLS `401`, wrong-purpose/wrong-phone committed attempt increments, 5-way concurrent barrier race (`1` win / `4` `401`), replay block, superseding, exhaustion, expiry, failed-dispatch invalidation, `OtpChal_single_terminal` CHECK, `hims_app` `DELETE` & `hims_audit_reader` `SELECT` `42501` denials, and `NotificationConsent` opt-in/opt-out gating.
  - `tests/pg/slice-d-patient-access.pg.test.ts`: **`2/2`** (`97.8s`).
  - `tests/pg/tenant-rls.pg.test.ts`: **`8/8`** (`46.3s`).
  - `tests/pg/privilege-separation.pg.test.ts`: **`6/6`** (`105.0s`).
  - `tests/pg/phase17-3b-audit-v2.pg.test.ts`: **`3/3`** (`92.3s`).
  - `tests/pg/phase17-3c-identity-auth.pg.test.ts`: **`3/3`** (`114.7s`).
- **Post-Test Invariants (`himss2-dev` direct):** **`INVARIANTS OK: 9 occupied bed(s) == 9 active admission(s); 29 bill(s); 180 AuditLog hash(es) (v1=180, v2=0, hwm=923); 11 COMPLETE AuditExport checkpoint(s); 37 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**

### Remaining Phase 17.3 Slice & External Gates
- **Slice 17.3-E** (Independent Release Verification) remains pending, along with live TRAI-DLT SMS/WhatsApp provider integration & delivery reconciliation testing, external human penetration testing, and practicing clinician hazard sign-off.

---

## 17. Slice 17.3-E / Batch E1 — Critical & High Remediation (`himss2-dev`, PG 18.7)

> **Scope & Safety Boundary:** Verified strictly on isolated Git branch `feat/himss-2-clinical-foundation` (baseline `3f4eb11`, preserved) and isolated Neon dev branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, synthetic data only). `main` (`06c03ca`), tag `v0.1.0-rc.1` (`083dea5`), Vercel production, Neon `production`, `audit-staging`, and `pre-increment2-20261219` remain untouched. Zero migrations added (`26` migrations unchanged). **Batch E1 passing does NOT authorize a clinical or production pilot** — Batch E2, external VAPT, real carrier integration, backup/DR automation, and clinician sign-off on all 7 `UNVALIDATED` hazards in [CLINICAL_HAZARD_REGISTER.md](clinical/CLINICAL_HAZARD_REGISTER.md) remain separate mandatory gates.

### Remediations Applied (See [16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md](audit/16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md))
- **`E-C01` (Critical, CH-01):** Hardened `src/app/(dashboard)/consultations/page.tsx` with `resetConsultationForm()` on selection change, `AbortController` + `detailRequestSeqRef` stale-response guards, derived `detailLoading`/`detailError`/`isFormBlocked` (zero synchronous `setState` in `useEffect`, zero swallowed `.catch(() => {})`), disabled Save while loading/errored, and a persistent patient identity/active-allergy banner (`Age • Gender • Active Allergies`).
- **`E-H01` (High):** Added conditional `REVOKE ALL ... FROM PUBLIC, "hims_audit_reader"` + `GRANT EXECUTE ... TO "hims_app"` for `public.user_has_other_org_membership(text)` in `prisma/sql/privilege-separation.sql`, proven live by running `npm run db:privileges:apply` + `npm run verify:privileges` on `himss2-dev`.
- **`E-H02` (High):** Extended `hashPhoneHmac(canonicalPhone, domain)` (`src/lib/otp-crypto.ts`) with domain-separated prefixes (`otp_phone`, `guest_ref`, `audit_dup_phone`) and replaced unsalted `hashOpaqueToken(canonicalPhone)` calls in `src/services/patient-access-service.ts` (`AuditLog.details.phoneHash` and `Appointment.guestRefHash`).
- **`E-H03` (High):** Extracted `verifyOtpChallengeInTx` / `consumeOtpChallengeInTx` (`src/services/otp-service.ts`), `recordNotificationConsentInTx` (`src/services/notification-consent-service.ts`), and `matchOrCreatePatientInTx` (`src/services/patient-access-service.ts`). Combined guest booking into a single atomic `withTenantTransaction` (`OtpChallenge FOR UPDATE` → `guest_cap` advisory lock → idempotency replay check → active booking cap → patient match → `issueTokenForSlotInTx` → consume OTP → consent write). Failed OTP attempts and duplicate-flag audits still commit cleanly; `409 SLOT_FULL` / cap failures roll back leaving OTP unconsumed and consent unchanged; exact idempotent retry replays cleanly.
- **`E-H04` (High):** Added `assertClientIpForRateLimit` and `enforceClientIpRateLimit` (`src/lib/rate-limit.ts`). In `NODE_ENV=production`, missing client IP (`"unknown"`) fails closed with `503 PROXY_IP_NOT_CONFIGURED` across login and public guest mutations instead of collapsing buckets or skipping `ipKey`; `ipKey` burst throttling is never skipped.
- **`E-H12b` (High):** Guarded `callNextToken` and `START_CONSULT` (`src/services/queue-service.ts`) against overwriting `QueueSession.currentTokenId` or stranding existing `CALLED`/`IN_CONSULTATION` tokens (`409 ACTIVE_TOKEN_EXISTS` / `ACTIVE_CONSULT_EXISTS`).
- **`E-M01`, `E-M07`, `E-M12` (Medium):** Reordered `updatePatient` (`src/services/patient-service.ts`) to acquire `lockPatientIdentity` before `lockPatientForUpdate` (eliminating `40P01` deadlock vs `matchOrCreatePatientInTx`); scoped `POST /api/auth/logout` (`src/app/api/auth/logout/route.ts`) to `where: { id, sessionVersion: payload.ver ?? 1 }`; added `lockPatientForShare` to `createConsultationAmendment` (`src/services/clinical-safety-service.ts`) and `processDischarge` (`src/services/discharge-service.ts`), and rejected unsorted out-of-order concurrent merge hops in `matchOrCreatePatientInTx`.
- **Regression Tests:** Added `tests/unit/batch-e1-regressions.test.ts` (`5` tests) and `tests/pg/batch-e1-regressions.pg.test.ts` (`3` tests); aligned `concurrency-locks.test.ts`, `auth-cookies.test.ts`, `session-revocation.test.ts`, `e1-remediation.pg.test.ts` (`VERCEL=1` check), and `slice-b-queue.pg.test.ts` (`HOLD` between called tokens + `150_000ms` timeout).

### Observed Verification Evidence (`Batch E1`)
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings).
- **`npx vitest run`:** **`38/38` files, `185/185` tests passed** (`2.54s`).
- **Privilege Reapplication & Catalogs (`himss2-dev` direct):** `npm run db:privileges:apply` exit `0`; `prisma migrate diff --exit-code` **`No difference detected.`**; `PG_OBJECTS OK` (`37` forced-RLS tables, `88` CHECKs, `16` pinned functions, `13` triggers, `10` append-only grant checks); `PRIVILEGES OK` (`hims_app`: `38` operational/tenant tables, `12` `SECURITY DEFINER` helpers; `hims_audit_reader`: `AuditLog` + `AuditExport` `SELECT`-only, `0` functions).
- **Complete Real PostgreSQL Suite (`himss2-dev` direct, `20/20` suites, `96/96` tests passed):**
  - Batch 1 (`9` green, `46` tests): `batch1-correctness` `5/5`, `payment-idempotency` `8/8`, `privilege-separation` `6/6`, `gate2-concurrency` `8/8`, `slice-a-scheduling` `4/4`, `increment2` `3/3`, `gate3-dto-pagination` `3/3`, `tenant-rls` `8/8`, `audit-export` `1/1`.
  - Batch 2 (`10` green, `46` tests): `batch-e1-regressions` `3/3`, `e1-remediation` `17/17`, `phase17-3a-transactions` `2/2`, `slice-e-clinical-safety` `6/6`, `phase17-1-hardening` `4/4`, `phase17-3c-identity-auth` `3/3`, `slice-d-patient-access` `2/2`, `phase17-3b-audit-v2` `3/3`, `phase17-3d-otp-consent` `3/3`, `phase17-2-audit` `3/3`.
  - Re-run post `HOLD` + timeout alignment: `slice-b-queue` `4/4` (`190.9s`).
- **Post-Test Invariants (`himss2-dev` direct):** **`INVARIANTS OK: 11 occupied bed(s) == 11 active admission(s); 40 bill(s); 223 AuditLog hash(es) (v1=180, v2=43, hwm=1292); 11 COMPLETE AuditExport checkpoint(s); 37 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**

### Independent Re-Verification & E1.1 Follow-Up Patch
Two independent read-only reviewers re-verified `7e977cd` against `3f4eb11` (`VERIFIED_FIXED`: `E-H01`, `E-H02`, `E-H04`, `E-H12b`, `E-M01`, `E-M07`; zero RLS/tenant/audit regressions) and caught **`E-C01` reading `a.allergen` instead of `a.substance`**, `listPatientAllergies` omitting merged source UHIDs, `RemoteBookingFlow` defaulting `smsConsent: false` / minting fresh `idempotencyKey` per submit, `!result.replayed` SMS guard missing, `SlotInstance -> Patient` 3-way lock inversion in guest booking, `IN_CONSULTATION` error wording, and missing `E-M12` PG coverage. All were fixed in **E1.1** and re-verified:
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings); **`npx vitest run`:** **`38/38` files, `185/185` tests passed** (`2.71s`).
- **Real PostgreSQL (`himss2-dev` direct):** `slice-b-queue` `4/4`, `slice-e-clinical-safety` `6/6`, `phase17-1-hardening` `4/4`, `phase17-3c-identity-auth` `3/3`, `slice-d-patient-access` `2/2`, and `batch-e1-regressions` **`4/4`** (`205.7s`, incl. new merged-source allergy + amendment/unmerge barrier test).
- **Post-E1.1 Catalogs & Invariants:** `PG_OBJECTS OK` (`37` forced-RLS, `88` CHECKs, `16` pinned functions, `13` triggers); `PRIVILEGES OK` (`38` tables, `12` helpers); **`INVARIANTS OK: 11 occupied bed(s) == 11 active admission(s); 40 bill(s); 223 AuditLog hash(es) (v1=180, v2=43, hwm=1419); 11 COMPLETE AuditExport checkpoint(s); 37 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**

---

## 18. Slice 17.3-E / Batch E2 — Queue, Notification, Consent, Recovery & Hygiene (`himss2-dev`, PG 18.7)

> **Scope & Safety Boundary:** Verified strictly on isolated Git branch `feat/himss-2-clinical-foundation` (baseline `eda10eb`) and isolated Neon dev branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, synthetic data only). `main` (`06c03ca`), tag `v0.1.0-rc.1` (`083dea5`), Vercel production, Neon `production`, `audit-staging`, and `pre-increment2-20261219` remain untouched. **Release status remains `FAIL`** — external VAPT, live TRAI-DLT/WhatsApp carrier testing, current-schema DR/PITR automation, India data residency, and clinician sign-off on all `7` `UNVALIDATED` hazards in [CLINICAL_HAZARD_REGISTER.md](clinical/CLINICAL_HAZARD_REGISTER.md) remain open Batch E3 gates.

### Remediations Applied (See [16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md](audit/16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md))
- **`E-H05` (High):** `transitionQueueToken(..., "COMPLETE")` (`src/services/queue-service.ts`) rejects non-`ADMIN` closure without a `Consultation` (`409 CONSULTATION_REQUIRED`); `ADMIN` closure without a note requires `reason >= 10` chars (`422 CLOSE_REASON_REQUIRED`) and audits `QUEUE_TOKEN_COMPLETED_WITHOUT_NOTE`.
- **`E-H06` (High):** `selectQuotaBucket` (`src/lib/queue-policy.ts`) and `issueTokenForSlotInTx` (`src/services/queue-service.ts`) reserve capacity for active unexpired `OFFERED` waitlist entries (`409 SLOT_RESERVED_FOR_WAITLIST`). Waitlist offer acceptors (`verifiedWaitlistOfferAcceptance: true`, set only in `acceptWaitlistOffer` after locking a valid `OFFERED` row) compete strictly on booked capacity so concurrent/anomalous multi-offer states never livelock. `updateSlotInstance` rejects shrinking below booked + active offers (`409 CAPACITY_BELOW_COMMITTED`), and `listAvailableSlotsForFacility` subtracts active holds via a single `groupBy`.
- **`E-H07` & `E-H08` (High):** `offerWaitlistVacancy` (`src/services/waitlist-service.ts`) chooses consented `SMS` → `WHATSAPP` → `IN_APP` fallback with masked recipient only; `bookRemoteGuestAppointment` (`src/services/patient-access-service.ts`) writes durable `PENDING` `NotificationDelivery` outbox rows inside the booking transaction (replacing detached fire-and-forget `void enqueueWithConsent`). `recoverAndRetryNotifications` resolves phones/display labels strictly in memory and gates dispatch through `enqueueWithConsent` (`CONSENT_REQUIRED` → `DEAD_LETTER`).
- **`E-H09` & `E-L05` (High/Low):** Added `GET/POST /api/notifications/consent` (`patients:write` — `ADMIN`/`RECEPTION`, expanding `authz-matrix.test.ts` to **`103`** handlers; `GET` looks up via `?patientId=` with zero raw phone in URL query string), auditing every opt-in/withdrawal with domain-separated `audit_consent_phone` HMAC (`NOTIFICATION_CONSENT_OPTED_IN` / `OUT`, zero raw phone PII).
- **`E-H10` & `E-L10` (High/Low):** Hardened `src/lib/notification-provider.ts` with `assertSafeGatewayUrl` (`https://` required outside local dev/test), `formatProviderRecipientPhone` (`+91...` SMS / `91...` Meta WhatsApp), Meta WhatsApp omitting unsupported `Idempotency-Key`, strict channel-routed `CompositeNotificationProvider.reconcileStatus(externalMessageId, channel)`, and production rejection instead of silent `DemoNoOpNotificationProvider` fallback on partial config.
- **`E-H11` & `E-H12a` (High):** Exported `maxDuration = 60` and returned HTTP `503` (total failure) / `207` (partial failure) from `/api/cron/waitlist-expire`, added structured non-PII `[WAITLIST_CRON_FACILITY_FAILED]` logging, dead-lettered exhausted stale `PENDING` rows (`attempts >= maxAttempts`), added `attempts < maxAttempts` to reclaim SQL, minted retry-specific attempt keys, and converted `reconcileExternalNotificationDeliveries` to `FOR UPDATE OF nd SKIP LOCKED` with a `20s` deadline and retryable `FAILED` clearing `reconciledAt` / `externalMessageId`.
- **Medium/Low Hygiene & Migration #27:** Added `20261230000000_batch_e2_active_doctor_and_hygiene` + rollback SQL (`E-M05` `AND d."active" = true` in `lookup_user_for_login`/`load_session_user_context`, `E-L07` `f."organizationId" = kd."organizationId"` in `resolve_kiosk_device`, `E-L01` `SET search_path = public, pg_temp` on `prevent_audit_log_mutation`); tightened `normalizeCanonicalPhone` + `phoneSchema` (`E-M03`); sanitized fallback `[API_ERROR]` logs (`E-M16`); added dry-run-default `scripts/purge-expired-otps.ts` (`E-M09`); expanded `.env.example` (`E-M17`); synced stale text in `docs/clinical/CLINICAL_HAZARD_REGISTER.md` (keeping all `7` hazards `UNVALIDATED`).

### Observed Verification Evidence (`Batch E2`)
- **`npm run typecheck && npm run lint && build:webpack`:** Exit `0` (`0` errors, `0` warnings); **`npx vitest run`:** **`39/39` files, `190/190` tests passed** (incl. `103`-handler `authz-matrix.test.ts` and `batch-e2-regressions.test.ts` `5/5`).
- **Migration #27, Rollback, Privilege Reapply & Catalogs (`himss2-dev` direct):** `prisma migrate deploy` + rollback drill + re-apply + `npm run db:privileges:apply` exit `0`; `prisma migrate diff --exit-code` **`No difference detected.`**; `PG_OBJECTS OK` (`37` forced-RLS, `88` CHECKs, `16` pinned functions, `13` triggers); `PRIVILEGES OK` (`38` tables, `12` helpers; `hims_audit_reader` `SELECT`-only on `AuditLog` + `AuditExport`, `0` functions).
- **Real PostgreSQL (`himss2-dev` direct, `13/13` impacted suites, `52/52` tests passed):**
  - Run 1: `batch-e2-regressions` `4/4`, `batch-e1-regressions` `4/4`, `phase17-1-hardening` `4/4`, `slice-d-patient-access` `2/2`, `phase17-3d-otp-consent` `3/3`, `phase17-2-audit` `3/3`.
  - Run 2 (post `E-H06` multi-offer livelock fix): `phase17-3a-transactions` `2/2`, `slice-b-queue` `4/4`, `slice-e-clinical-safety` `6/6`, `phase17-3c-identity-auth` `3/3`, `privilege-separation` `6/6`, `phase17-3b-audit-v2` `3/3`, `tenant-rls` `8/8`.
- **Post-Test Invariants (`himss2-dev` direct):** **`INVARIANTS OK: 11 occupied bed(s) == 11 active admission(s); 40 bill(s); 223 AuditLog hash(es) (v1=180, v2=43, hwm=1619); 11 COMPLETE AuditExport checkpoint(s); 37 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**

### Independent Re-Verification & Batch E2.1 Follow-Up (`d2c8c41` → `accc152`)
Dual independent read-only reviewers audited `d2c8c41` (`VERIFIED_FIXED`: `E-H05`, `E-M05`, `E-L01`, `E-L05`, `E-L07`, `E-M16`, `CLINICAL_HAZARD_REGISTER.md`; zero RLS/tenant/audit regressions) and flagged actionable gaps fixed in **`accc152` (Batch E2.1)** (`18 files changed, +574/-106`, zero migration): global `40_000ms` cron `deadlineAt`, `attempts: claimed.nextAttempts` & `status: "SENT"` outbox/reconcile guards, `f."organizationId" = nd."organizationId"` join binding, sanitized dispatch/gateway error codes, `dispatchIdempotentWaitlistNotification` external-channel block, 11-var partial-config detection in `getNotificationProvider()`, embedded URL credential & non-numeric `WHATSAPP_PHONE_NUMBER_ID` rejection, `TraiDltOtpVerificationProvider` URL/phone helper reuse, `GET /api/notifications/consent?patientId=`, `verifiedWaitlistOfferAcceptance`, `updateSlotInstance` `CAPACITY_BELOW_COMMITTED`, `listAvailableSlotsForFacility` `groupBy` hold subtraction, `common.phoneSchema` + `00910`/`0910`/`9100` normalization, and `scripts/purge-expired-otps.ts` `MIGRATION_DATABASE_URL` + `rolbypassrls` + `LIMIT 1000` batching.
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`24s` webpack build); **`npx vitest run`:** **`39/39` files, `190/190` tests passed** (`2.86s`, `103`-handler authz matrix).
- **Impacted Real PostgreSQL (`himss2-dev` direct, `5/5` suites, `16/16` tests, `674.83s`):** `batch-e1-regressions` `4/4`, `batch-e2-regressions` `4/4`, `phase17-3a-transactions` `2/2`, `slice-d-patient-access` `2/2`, `phase17-1-hardening` `4/4`.
- **Post-E2.1 Invariants & Dry-Run:** **`INVARIANTS OK: 11 occupied bed(s) == 11 active admission(s); 40 bill(s); 223 AuditLog hash(es) (v1=180, v2=43, hwm=1712); 11 COMPLETE AuditExport checkpoint(s); 37 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`** · `scripts/purge-expired-otps.ts` dry-run: `0 OtpChallenge row(s) eligible for purge (cutoff=2026-11-19T16:44:33.672Z, days=30, mode=BYPASSRLS).`
- **Final Re-Verifier Verdict (`d2c8c41..accc152`):** Zero new regressions; **`VERIFIED_FIXED`**: `E-H05`, `E-H06`, `E-H07`, `E-H08`, `E-H10`, `E-H11`, `E-H12a`, `E-M03`, `E-M05`, `E-M09`, `E-M16`, `E-M17`, `E-L01`, `E-L05`, `E-L07`, `E-L10`, `CLINICAL_HAZARD_REGISTER.md` (all `7` hazards `UNVALIDATED`). **`PARTIAL`**: `E-H09` (`consentSourceSchema` still allows formatted hyphenated/spaced phone strings like `"987-654-3210"`). See [16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md](audit/16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md) Section 9 for full caveats and deferred items.

### Batch E2.2 Closure of `E-H09` (`8c4aee8` → `87447bc`) — Application Freeze Point
Closed the sole remaining `PARTIAL` High finding **`E-H09`** (`6 files changed, +229/-12`, zero migration): replaced `consentSourceSchema` with the 9-value `NOTIFICATION_CONSENT_SOURCES` allowlist enum (`src/validators/patient-access.ts`, enforced in both `POST /api/notifications/consent` and `recordNotificationConsentInTx`), added `canonicalIndianMobileSchema` (`/^[6-9]\d{9}$/`, no trimming/NFKC/formatting) on `POST /api/notifications/consent` `phone` (leaving public guest/kiosk schemas untouched), and added unit + HTTP API + PG service-boundary regression coverage.
- **`npm run typecheck && npm run lint && npx vitest run && npm run build:webpack`:** Exit `0` · **`40/40` files, `195/195` tests passed** (`2.46s`, incl. `notifications-consent-route.test.ts` `4/4`, `batch-e2-regressions.test.ts` `6/6`, `103`-handler `authz-matrix.test.ts`).
- **Real PostgreSQL (`himss2-dev` direct, `2/2` suites, `7/7` tests, `208.06s`):** `batch-e2-regressions.pg.test.ts` `4/4` (`153.5s`), `phase17-3d-otp-consent.pg.test.ts` `3/3` (`53.8s`).
- **Post-E2.2 Invariants & Exports:** **`INVARIANTS OK: 11 occupied bed(s) == 11 active admission(s); 40 bill(s); 223 AuditLog hash(es) (v1=180, v2=43, hwm=1733); 11 COMPLETE AuditExport checkpoint(s); 37 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**
- **Independent Read-Only Verdict (`8c4aee8..87447bc`, `ba4c598a`):** **`E-H09` = `VERIFIED_FIXED`** (zero regressions; minor Low/Info notes logged in Section 9 of [16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md](audit/16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md)). **Overall release verdict remains `FAIL`** pending Batch E3 external gates and clinician sign-off on all `7` `UNVALIDATED` hazards.

### Batch E3-A / E3-A.1 / E3-A.1.1 — Loopback Validation, Cross-Tab Facility Isolation, Demo Gate & 5 PG Tests (`8c8e719` → `6bd94aa` → `6e11ec6`)
- **E3-A Loopback PG 18.6 Validation (`87447bc`, zero app edits):** Global `AuditChainState FOR UPDATE` retained (`1,922.09` / `1,771.46` raw audit TPS at `50`/`150` concurrent with `0` pool timeouts; full HTTP `perf-lab.ts` `17,730` reqs: `291.58 RPS` / `p99=338.59ms` at `50` VUs vs historical `264.64ms` pre-RLS/pre-Audit-v2 baseline, `0% 5xx`, `0` deadlocks through `150` VUs). Billing `INT4` ceiling (`₹2.15 Cr`) retained (`422 BILL_TOTAL_OVERFLOW`). Disposable Neon branch `e3a-bench-tmp` deleted cleanly post-probe.
- **E3-A.1 (`6bd94aa`) + E3-A.1.1 (`6e11ec6`, zero migrations):** Centralized `X-Expected-Facility-Id` check (`409 FACILITY_CONTEXT_CHANGED` in `src/proxy.ts`), `AppShell.tsx` `window.fetch` wrapper + `BroadcastChannel` (`senderTabId` suppresses self-tab banner), `switch-facility` tx re-checking `user.active`, `sessionVersion`, `Organization.active`, `Facility.active`, `FacilityMembership.active`, and `Doctor.active` (nulling `doctorId` when non-`DOCTOR`/inactive), `NEXT_PUBLIC_ENABLE_DEMO_LOGIN` dynamic-key runtime gate (zero hardcoded passwords in `LoginForm.tsx`, prod blocks `@hims.demo` & `.hims.demo`), untracked `AGENTS.md` removed, unit + 5 PG tests added (`e3a1-invariants.pg.test.ts` asserts singleton `prisma` is `hims_app` with `rolbypassrls === false`).
- **`npm run typecheck && npm run lint && npx vitest run && npm run build:webpack`:** Exit `0` · **`41/41` files, `198/198` tests passed** (`2.66s`, incl. `103`-handler `authz-matrix.test.ts`, `e3a1-isolation-demo.test.ts` `3/3`).
- **Real PostgreSQL (`himss2-dev` direct, `5/5` suites, `30/30` tests):** `e3a1-invariants` **`5/5`** (`50.12s` re-verified on `6e11ec6`), `tenant-rls` `8/8`, `privilege-separation` `6/6`, `phase17-3b-audit-v2` `3/3`, `payment-idempotency` `8/8`.
- **Post-E3-A.1.1 Invariants & Exports:** **`INVARIANTS OK: 11 occupied bed(s) == 11 active admission(s); 40 bill(s); 223 AuditLog hash(es) (v1=180, v2=43, hwm=1790); 11 COMPLETE AuditExport checkpoint(s); 37 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**
- **Independent Read-Only Verdict (`856c23a0` on `6bd94aa`, `2a78ae89` on `6e11ec6`):** **Close E3-A.1** — zero regressions, zero scope creep; all 4 E3-A.1.1 follow-ups `VERIFIED_FIXED` (non-blocking notes on missing-header pass-through, child-before-parent `useEffect` mount race, and wiring `PG_APP_TEST_DATABASE_URL` in `ci.yml` `pg-verify` recorded in [16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md](audit/16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md) Section 10). **Overall release verdict remains `FAIL`.**

### Batch E3-B / E3-B.1 — Stale-Call Auto-Hold, Waitlist Offer Hardening, Immutable Payment Replay, Hindi E2E & Rollback Drill (`cee54e2` → `cf8cea7` → `4a9d1b4`)
- **Scope (`0` schema migrations, local unpushed):** `#15` `sweepStaleCalledTokens` (`ON_HOLD`, canonical lock order, UTC `(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')` predicate, `Number.isFinite` guards, SQL `seenIds` exclusion, structured `[CALLED_AUTO_HOLD_SKIPPED]` warning logs); `#16` `offerWaitlistVacancy` DB UTC clock + per-`(org, fac, patient, dept, date)` `pg_advisory_xact_lock` loop re-check, `timingSafeEqual` `offerCode` check rejecting explicit empty/whitespace, `readJsonBody(..., true)` strict empty-only parsing (`400 INVALID_JSON` / `413` preserved); `#24` immutable `payment` receipt + live `bill` + `replaySemantics: "IMMUTABLE_PAYMENT_LIVE_BILL"` across all 5 return paths; `#30` `?lang=hi` SSR wiring, terminal `404` poll stop in `LiveTokenTracker.tsx`, narrowed console `404` filter + `securitypolicyviolation` listener in `verify_hindi_responsive.py`; `#36` `rollback-privilege-separation.sql` least-privilege tightening + full 4-function restoration in `rollback-phase17-2-audit-remediation.sql`.
- **`npm run typecheck && npm run lint && npx vitest run && npm run build:webpack`:** Exit `0` · **`42/42` files, `201/201` tests passed** (`3.34s`, incl. `103`-handler `authz-matrix.test.ts` and `batch-e3b.test.ts` `3/3`).
- **Local PG 18.6 Drill (`#30` + `#36`, exit `0`, `57s`):** `#30` Hindi responsive sweep **`12/12`** (`kiosk`, `book`, `display`, `tracker` × `375×812`, `768×1024`, `1280×800`; `0` overflow, `0` unexpected console/page/CSP/HTTP errors); `#36` sequential rollback drill **`12/12`** (`ON_ERROR_STOP=1`, reverse order across all `12` scripts in `prisma/sql/`).
- **Real PostgreSQL (`himss2-dev` direct):** `hims_app` suites (`phase17-3a-transactions` `2/2`, `batch-e2-regressions` `4/4`, `batch-e3b` `3/3` re-verified on `4a9d1b4` incl. `Asia/Kolkata` non-UTC session check & concurrent cross-slot offer race) + owner `payment-idempotency` `8/8` (`[POOL-PEAK] max=10`).
- **Post-E3-B.1 Invariants & Exports:** **`INVARIANTS OK: 11 occupied bed(s) == 11 active admission(s); 40 bill(s); 223 AuditLog hash(es) (v1=180, v2=43, hwm=1875); 11 COMPLETE AuditExport checkpoint(s); 37 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.`** · **`AUDIT EXPORTS RECONCILED OK: verified 11 COMPLETE export checkpoint(s).`**
- **Independent Read-Only Verdict (`d612e6e5` on `cf8cea7` → `4a9d1b4`):** **`CLOSE_E3B`** — all 5 findings **`VERIFIED_FIXED`**, zero new regressions (non-blocking notes logged in [16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md](audit/16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md) Section 11). **Overall release verdict remains `FAIL`.**

### Batch E3-C / E3-C.1 — Facility-Scoped `updateUser` (`E-M06`), Care-Relation Fixes (`E-M13`), CI Parity & Full Local PG 18.6 Rehearsal (`4593963` → `2c7ea29` → `7f390b1`)
- **Scope (`0` schema migrations, local unpushed):** `E-M06` (`src/lib/db-locks.ts`, `src/services/user-service.ts`: `lockActiveFacilityAdminsForUpdate`, refresh `existing` + `targetFm` inside lock, `fmAdmins` joined with `user: { active: true }` checked BEFORE `user_has_other_org_membership`, global `tx.user.count` strictly below multi-org early return, `ignoredGlobalNameChange: true` audit, `effectiveRole` in `shouldRevokeSessions`); `E-M13` (`listPatients`/`getPatientProfile` exclude `CANCELLED`, `assertDoctorPatientCareRelationship` includes `mergedIntoPatientId`); `.github/workflows/ci.yml` (`PG_APP_TEST_DATABASE_URL`, `PG_AUDIT_READER_TEST_DATABASE_URL`, `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`, split `pg-verify` Pass 1/2, `browser-verify` `APP_ORIGIN` + `TRUSTED_IP_HEADER=x-real-ip` + `BROWSER_E2E_CLIENT_IP=127.0.0.1` + `verify_hindi_responsive.py`); `phase17-3b` fresh-DB determinism + `slice-b` relative future slot timestamps; E3-B backlog (`errCode` regex bound, `AuditLog_seq_seq` `UPDATE` revoked in break-glass rollback).
- **`npm run typecheck && npm run lint && npx vitest run && npm run build:webpack`:** Exit `0` · **`43/43` files, `207/207` tests passed** (`2.79s`, incl. `103`-handler `authz-matrix.test.ts` and `batch-e3c.test.ts` `6/6`).
- **Full Local PG 18.6 CI-Parity Rehearsal (`task-12672`, `timezone=UTC`, `2m6s`, exit `0`):** `27/27` migrations; **`21/21` owner PG suites (`102/102`, incl. `gate2-concurrency` & new `phase17-3c` test #4) + `2/2` `hims_app`-only suites (`8/8`) = `23/23` files / `110/110` real PG tests passed**; `verify_browser_e2e.py` PASS (`UHID=HIMS-2026-00072`) + `verify_hindi_responsive.py` **`12/12`**; post-browser `INVARIANTS OK` (`41` v2 hashes, `hwm=329`, `37` forced-RLS tables, `13` triggers) & `PRIVILEGES OK` (`38` tables, `12` helpers); `rollback-privilege-separation.sql` verified **`f|t|f|f`**.
- **Independent Read-Only Verdict (`1995466f` on `2c7ea29` → `7f390b1`):** **`CLOSE_E3C`** — all items **`VERIFIED_FIXED`**, zero new regressions (PostgreSQL UTC prerequisite, 10 sibling PG test files with hardcoded `2026-12-22..29` dates, same-org multi-facility boundary, and retained `EMAIL_EXISTS` contract documented in [16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md](audit/16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md) Section 12). **Overall release verdict remains `FAIL`.**

### Batch E3-D / E3-D.1 — `E-M04` Audit Export Hardening, `mergedAt` Flooring, CI Staging Parity & Zero Expiring PG Dates (`b29d350` → `1d05601` → `34714fa`)
- **Scope (`0` schema migrations, local unpushed):** Removed duplicate `records` payload from `exportAuditLogsSnapshot` (`dashboard-service.ts`; `verify-audit-scale.ts` switched to `manifest.metadata.recordCount`), upgraded `scripts/export-audit-logs.ts` to keyset-paginated `LIMIT 2000` batches anchored at `lastDbSeq`, missing-`lastRecordId` fail-closed, and `fsyncSync` + `renameSync`; floored `Patient.mergedAt` via `date_trunc('milliseconds', CURRENT_TIMESTAMP)` (`clinical-safety-service.ts:435`); cleaned `ci.yml` `pg-verify` repeats and guarded `pg-staging` multi-role suites; added IST-aligned `futureLocalDate` / `futureSlotWindow` helpers in `pg-test-helper.ts` migrating all 10 expiring `2026-12-22..29` PG test files (`0` expiring slot dates remain).
- **Verification Evidence:** On `1d05601`: `typecheck`, `lint` (`0` errors / `0` warnings), `build:webpack` (`3.6s`), Vitest **`43/43` files / `207/207` tests** (`2.50s`); full local PG 18.6 CI-parity rehearsal (`task-12798`, `1m49s`): `27/27` migrations, **`23/23` real PG suites / `110/110` tests**, `verify_browser_e2e.py` PASS (`UHID=HIMS-2026-00072`), `verify_hindi_responsive.py` **`12/12`**, `INVARIANTS OK`, `PRIVILEGES OK`, rollback **`f|t|f|f`**. On `34714fa`: `typecheck`, `eslint scripts/export-audit-logs.ts`, `3/3` audit-export unit suites (`14/14`), and targeted local PG 18.6 `audit-export.pg.test.ts` **`1/1`** (`9.378s` under `hims_audit_reader`).
- **Independent Read-Only Verdict (`e88705c6` on `1d05601`, follow-ups closed in `34714fa`):** `CONDITIONAL_PASS` → `34714fa` closed `pg-staging` guard, `lastDbSeq` anchoring, missing-ID fail-closed, and `fsyncSync` (true line-by-line disk streaming & per-row `hashVersion` disclosure remain documented in [16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md](audit/16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md) Section 13). **Overall release verdict remains `FAIL`.**

### Batch E3-E — Constant-Memory Streaming Exporter, `E-M11` Safety Disclosure & External Gate Packet (`253f195` → Batch E3-E)
- **Scope (`0` schema migrations, local unpushed):** Exported `normalizeJsonValue` / `normalizeIsoTimestamp` (`src/lib/audit-export.ts`); rewrote `scripts/export-audit-logs.ts` (`E-M04`) to true `O(batch)` constant-memory keyset disk streaming (`LIMIT 2000`, `writeAllSync`, rolling SHA-256, `fsyncSync`, `manifest.json`-last commit ordering, `nextExpectedDbSeq` incremental checkpoint anchoring, fail-fast signing validation, `BigInt`-safe `dbSeq`); updated `UCUM_VITALS_UNITS` (`"0.1 Cel"`, `"0.1 cm"`) + `Patient360Panel.tsx` adult-only disclosure, `ageYears: number` typing, and `<18y` amber `role="alert"` pediatric banner (`E-M11` / `CH-06`); authored [BATCH_E3_RELEASE_GATE_PACKET.md](operations/BATCH_E3_RELEASE_GATE_PACKET.md); synced `docs/task.md` & `docs/memory.md`.
- **Verification Evidence:** `task-12895` (`58s`): `typecheck`, `lint` (`0` errors / `0` warnings), Vitest **`43/43` files / `207/207` tests** (`2.95s`), `build:webpack` (`5.5s` compile, `7.3s` TS, `25/25` pages). `task-12896` (`50s`): disposable local PG 18.6 UTC (`27/27` migrations, privilege separation, seed) + `tests/pg/audit-export.pg.test.ts` **`1/1`** (`14.201s`). Post-review **`E3-E.1`** (`e60a936d` `CONDITIONAL_PASS` → `0` `CRITICAL`/`HIGH`): added `createPrivateKey` Ed25519 check, trimmed HMAC check, strict `--hash-version`, fail-closed `--prev-manifest` guards (`export-audit-logs.ts` & `verify-audit-export.ts`), sign-before-`renameSync(records.jsonl)`, packet `Section 6` fix, `.env.example` & `CH-06` alignment; re-verified via `task-12926` (`typecheck`, `eslint`, negative CLI checks) and `task-12927` (`audit-export.pg.test.ts` **`1/1`**, `16.095s`). Pre-push full CI-parity gate (`93529e2`): `task-12994` (`typecheck`, `lint`, Vitest **`43/43` / `207/207`**), `task-12988` (disposable PG 18.6 UTC, `3m19s`: `27/27` migrations, **`23/23` PG suites / `110/110` tests**, `verify_browser_e2e.py` `PASS`, `verify_hindi_responsive.py` **`12/12`**, `INVARIANTS OK`, `PRIVILEGES OK`, rollback **`f|t|f|f`**), and `mysql2@3.27.0` override fixing `GHSA-f763-mv98-7rv9` (`AUDIT DEPS OK: critical=0, unallowlistedHigh=0, expiredAllowlist=0, allowlistedHigh=1`). **Overall release verdict remains `FAIL`** and all **`7/7`** clinical hazards remain **`UNVALIDATED`**. See [16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md](audit/16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md) Section 14.

---

## 19. Open Deferred Items (Human / Non-Code Sign-Offs)
- **Optional Voiceover Narration:** Silent captioned `1m54s` MP4 walkthrough is recorded in `docs/walkthrough/`; record personal voiceover/upload URL into `docs/submission.md` when ready.
- **Dev-Only Transitive Advisory:** `effect <=3.22.0` (`GHSA-7589-6fvf-x4pw`) under `prisma -> @prisma/config` (allowlisted until `2027-03-31`; never bundled into runtime).
- **Pre-Production Clinical/Compliance Sign-Off:** See [docs/compliance/ENTERPRISE_READINESS_CHECKLIST.md](compliance/ENTERPRISE_READINESS_CHECKLIST.md) (manual NVDA/VoiceOver/TalkBack review, external `180`-day CERT-In SIEM log archival, scheduled automated DR drills, private Vercel/Neon IAM review, and formal `DPDP Act 2023` governance).

---

## 20. Draft PR CI Green (`fde536a`), Phase A Containment, Secret Rotation, Gate 3 PITR Drill, Gate 4 Audit & ₹0 Go-Live Kits (`2026-12-23 IST`)

> **Release Boundary:** All evidence below reflects strictly **synthetic data** on free-tier infrastructure. Overall real-patient production verdict remains **`FAIL` (`HARD HOLD` / `NO-GO`)** until a hospital funds the paid gates and practicing clinicians sign off `CH-01`–`CH-07` (`CH-08`–`CH-17` remain out of Batch E3 scope).

### 20.1 Draft PR `#1` (`fde536a`) & Stacked Draft PR `#2` (`dd32da9`)
- **`fde536a` fixes** (caught by initial PR `#1` CI run `51242633905`): added `--org-id org_default --facility-id fac_default` to `.github/workflows/ci.yml` `audit:export`; guarded `a.id === selectedId` in `src/app/(dashboard)/consultations/page.tsx` (regression in `tests/unit/batch-e1-regressions.test.ts`).
- **PR `#1` GitHub Actions Run [`51244820858`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51244820858) (`fde536a`):** **`verify: success`**, **`pg-verify: success`**, **`browser-verify: success`** (`pg-staging: skipped`, `release: skipped`).
- **Baseline `06c03ca` advisory note:** `main` nightly [`51016129737`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51016129737) and `release/production` push [`51247706246`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51247706246) pass `pg-verify`/`browser-verify` and fail solely on `audit:deps` (`mysql2@3.24.4` `GHSA-f763-mv98-7rv9`, patched to `^3.27.0` in `f3acebc`/`fde536a`).
- **Stacked Draft PR `#2` (`docs/adr-032-hic-proposal` @ `dd32da9`):** `3` docs files (`+142/-0`: `ADR-032` `PROPOSED`, fenced `CH-08`–`CH-17` `UNVALIDATED`, `docs/operations/PHASE_18_HIC_ACCEPTANCE.md`).

### 20.2 Phase A Containment & Secret Rotation (Stages 1–10 `PASS`)
- Evidence files under `docs/operations/evidence/00-containment/`: `github-vercel-readonly-audit.md`, `a03-vercel-decoupling.md`, `github-protection-hardening.md`, `preview-db-isolation.md`, `secret-rotation-checklist.md`.
- **Containment:** GitHub `MIGRATION_DATABASE_URL` absent; Vercel Production Branch decoupled `main` → `release/production` (`06c03ca`); GitHub `protect-main` ruleset (`<gh-ruleset-id>`) & `production` reviewer active; Preview `DATABASE_URL` (`<vercel-preview-db-env-id>`) remediated from Neon `production` to `himss2-dev` (`hims_app` pooled, `rolbypassrls=false`).
- **Secret Rotation (zero secrets printed/logged/written to disk):** `9/9` live Neon roles rotated (`production` `05:27:27Z–05:27:35Z`, `himss2-dev` `05:16:19Z–05:16:27Z`, `audit-staging` `05:16:45Z–05:16:52Z`; `pre-increment2-20261219` confirmed unmounted / zero compute endpoint); Vercel `AUTH_SECRET` split from shared `encrypted` `readable-secret` into separate `sensitive` `production` (`<vercel-prod-auth-env-id>`) & `preview` (`<vercel-preview-auth-env-id>`) rows; `PHONE_HASH_SECRET` & `OTP_HASH_SECRET` added (`preview`, `sensitive`); **`0` `readable-secret`**.
- **Post-Rotation Live Verification:** Preview `dpl_FgmPosBCxUCb8nWBHcWZbeZZuq1g` (`fde536a`): `200 /api/health` ↔ `himss2-dev` `backend_start 05:20:33.077Z`, `200 /api/public/slots?facilityCode=MAIN` ↔ `query_start 05:20:35.830Z`, `401 /api/auth/me`. Production `dpl_C9SDYTith58WR4Y9h1pRpR3AYWMx` (`ec251d4`, docs-only diff from `06c03ca`): `200 /api/health` (`09:00:22.998Z`) ↔ `production` `hims_app` `backend_start 09:00:22.987Z` / `query_start 09:00:22.993Z`, `401 /api/auth/me`, **`16` migrations** unchanged (`patients=4`, `bills=1`, `audit_logs=34`, `audit_exports=8`). Local `.env` blanked (`len=0`, gitignored). Temporary Vercel Protection Bypass & Shareable Link removed/revoked (owner-confirmed `2026-12-23`).

### 20.3 Gate 3 (Option A) PITR Recovery Drill, Gate 4 Audit & ₹0 Go-Live Kits
- **Gate 3 PITR Drill (`docs/operations/evidence/03-dr-pitr/dr-drill-report.md`):** Isolated branch `dr-gate3-20261223` (`br-quiet-frost-avmuehy1`) restored from `production` (`2026-12-23T04:56:06Z`, `parent_lsn: 0/25D6B30`), upgraded `16 → 27` (`11` delta migrations) + `apply-privilege-separation.ts` (without `--create-local-roles`), passed `migrate diff`, `verify:pg-objects`, `verify:privileges`, `verify:invariants`, `audit:verify:exports`, streaming `hims_audit_reader` Ed25519 export (`audit-4fc3a7e0-e3b9-40c9-bd31-ed47d4862996`, `records=34`), zero-DB offline verify, and negative tamper check (`RTO ~17.3s` ready / `4m 00.2s` verified, `RPO 0s`). Temp branch deleted (`storage_deleted`) and `snap-fancy-fire-avkssov1` preserved untouched. **Snapshot-based restoration remains `UNVALIDATED`** (Free tier `1/1` cap `HTTP 422`).
- **Gate 4 Live Free-Tier Checks (`docs/operations/evidence/04-neon-siem/gate4-baseline-audit.md`):** `subscription_type: "free_v3"`, `history_retention_seconds: 21600` (`6h`), `schedule: []`, **`update_branch(protected: true)` rejected `[HTTP 422] Protected branches aren't available on your current plan.`**, Vercel `Hobby`, and **`Neon/list_regions` confirms zero India regions** (closest is `aws-ap-southeast-1` Singapore).
- **₹0 Buyer-Ready Kits (`SECRET_HITS=0`):** [clinician-walkthrough-kit.md](operations/evidence/06-clinical/clinician-walkthrough-kit.md), [vapt-scope-sheet.md](operations/evidence/01-vapt/vapt-scope-sheet.md), [deployment-blueprint-and-cost-matrix.md](operations/evidence/04-neon-siem/deployment-blueprint-and-cost-matrix.md), [dlt-whatsapp-dpdp-templates.md](operations/evidence/05-residency-dpdp/dlt-whatsapp-dpdp-templates.md), [BATCH_E3_RELEASE_RECOVERY_PLAN.md](operations/BATCH_E3_RELEASE_RECOVERY_PLAN.md), and [evidence/README.md](operations/evidence/README.md).

---

## 21. Phases 18–23 HIC, FHIR R4 Prep, Track 1 Offline/PWA/Tauri 2 & `himss2-dev` `36`-Migration Verification (`2026-12-24 IST`)

> **Release Boundary:** Draft PRs `#4`–`#8` remain **`DO-NOT-MERGE`**. Neon `production` (`16` migrations), `main` (`01c6245`), and `release/production` (`06c03ca`) remain untouched. Overall real-patient verdict remains **`FAIL` (`HARD RELEASE HOLD`)**; **`CH-01`–`CH-17` remain `UNVALIDATED`**.

### 21.1 Draft PR `#8` (`feat/hic-phases-18-23-and-offline` @ `4ac43ab` code)
- **Additive Migrations (`#33`–`#36`):** `20270105000000_phase18_hic_foundation`, `20270106000000_phase19_nutrition_dietetics`, `20270107000000_phase20_yoga_naturopathy_physio`, `20270108000000_phase21_22_mental_health_and_reviews`.
- **Independent Read-Only Security Audit:** First pass `CHANGES_REQUIRED` (`2` `P1`, `4` `P2`, `P3` items — all fixed with regression coverage in `f89f911`); delta re-review confirmed **`APPROVE`** (incl. `MentalHealthAccessGrant` anti-self-grant CHECK/RLS, `assertDoctorPatientCareRelationship`, `RECEPTION` exclusion from `hic:mental_health_read`, valid `10*-1.cm` UCUM + `ENTERED_IN_ERROR` FHIR mapping, `GROUP_SESSION_LEAD`, crisis self-escalation block, `BYPASSRLS` guards, `.dockerignore`, and Tauri 2 `windows: []` + RFC 1123 HTTPS-only port `443` `WebviewWindowBuilder`).
- **Offline / PWA / Tauri Polish (`73178d2`):** Mounted zero-PHI `ServiceWorkerRegistrar.tsx` (`https:`/`localhost` guard), digest-pinned all Docker base images (`node:22-alpine`, `postgres:18-alpine`, `caddy:2-alpine`), and added `src-tauri/icons/icon.ico` — **`cargo check --manifest-path src-tauri/Cargo.toml` passed (`1.58s`)**.
- **Interactive `/hic/*` UI, Playwright E2E Step `3H` & CI Rollback Drill (`4ac43ab`):** Added WCAG-labeled staff write forms & `409` digest-bound acknowledgement flows across `/hic`, `/hic/nutrition`, `/hic/wellness`, `/hic/mental-health`, and `/hic/reviews`; added Step `3H` in `tests/e2e/verify_browser_e2e.py` (init 7 services, WCAG checks, `ADMIN` `403` on `MentalHealthNote`); added `verify:credentials` + disposable `himss_hic_rollback_ci` Phases 18–22 rollback drill in `.github/workflows/ci.yml`.
- **Local Verification (`4ac43ab`):** `python -m py_compile`, `npm run typecheck`, `npm run lint` (`0` errors / `0` warnings), `npm test` (**`54/54` files, `254/254` tests**, `142` HTTP handlers in `authz-matrix.test.ts`), and `npm run build:webpack` (`31/31` pages) all exited `0`.
- **GitHub Actions CI Run [`51512007019`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51512007019) (`#46`, `4ac43ab`):** **`completed / success`** (`04:47:12Z`–`04:49:49Z`):
  - `verify`: **`success`**
  - `pg-verify`: **`success`** (all `16/16` steps, incl. `tests/pg/hic-mental-health-rls.pg.test.ts`, Pass 1/2, `verify:invariants` on `55` forced-RLS tables / `20` triggers, offline Ed25519 audit verify, `verify:credentials`, and disposable HIC Phases 18–22 rollback drill)
  - `browser-verify`: **`success`** (incl. Step `3H` `/hic/*` & post-E2E invariants/grants)
  - `pg-staging` / `release`: `skipped`
  - `Vercel`: **`success`** (`Deployment has completed`)
- **Prior Baseline Note (`9fa6f98` run `51503644771` & `01b9677` run `51504508190`):** Verbatim `pg-verify` log confirmed `tests/pg/hic-mental-health-rls.pg.test.ts` `5/5` on both passes (`520ms` / `538ms`) and `PG_OBJECTS OK:` (`55` `ENABLE+FORCE RLS`, `128` CHECKs, `20` triggers, `17` append-only grant checks); `01b9677` deactivated synthetic fixture users/memberships in `afterAll` so Pass 2 `gate2-concurrency` last-active-admin race stays isolated.

### 21.2 Isolated Neon `himss2-dev` (`32 → 36`) & `production` Untouched Check
- **`himss2-dev` (`br-lucky-queen-avvzdh6e`, `raspy-fire-63347580`):** Applied `#33`–`#36` atomically via `Neon/run_sql_transaction` with exact SHA-256 `_prisma_migrations` checksums. Live SQL verification confirmed `migrations_applied=36`, `forced_rls_tables=55`, `immutability_chain_triggers=20`, exact `MentalHealthNote` policies (`["mh_note_insert_treating_only", "mh_note_select_treating_or_grant"]`), exact `MentalHealthAccessGrant` policies (`["tenant_iso_mhgrant_insert", "tenant_iso_mhgrant_select", "tenant_iso_mhgrant_update"]`), `MhGrant_no_self_grant=true`, `append_only_bad_grants=0`, `audit_reader_hic_grants=0`, `hims_app` `rolbypassrls=false` (`0` rows unset / `ADMIN` / `doc_g6_west` contexts), and `AuditLog` hash chain intact (`229` rows, `last_seq = hwm_seq = 1881`, `head_hash_matches=true`, `broken_adjacent_links=0`).
- **Neon `production` (`br-snowy-mountain-avv99u0g`):** Verified untouched — `prod_migrations=16`, `prod_patients=4`, `prod_no_mh_note_table=true`.
- **Consolidation Guide:** [DRAFT_PR_CONSOLIDATION_CHECKLIST.md](operations/DRAFT_PR_CONSOLIDATION_CHECKLIST.md).

---

## 22. `v0.3.0-engineering-baseline`, Draft PR `#9` (Neon Skills) & Draft PR `#10` (Slices 1–5 Integration, `himss2-dev` `36 → 38`) (`2026-12-24 IST`)

> **Release Boundary:** Draft PRs `#9` and `#10` remain **`DO-NOT-MERGE`**. Protected branches (`main` @ `e8c8b37`, `release/production` @ `06c03ca`) and Neon `production` (`16` migrations) remain untouched. Overall real-patient production verdict remains **`FAIL` (`HARD RELEASE HOLD`)**; **`CH-01`–`CH-17` remain `UNVALIDATED`**.

### 22.1 Engineering Baseline & GitHub Housekeeping
- **Merged to `main` (`e8c8b37`, tag `v0.3.0-engineering-baseline`):** PRs `#5` (`02ffe57`), `#7` (`9824390`), `#8` (`e8c8b37`); PRs `#4` and `#6` marked superseded (`#6` comment: `#issuecomment-8032629015`) with all source branches preserved.
- **Branch Protection & Stale Gates:** `protect-release-production` active on `release/production` (`06c03ca`). Rejected all three stale waiting `production` deployment gates on push CI runs `51518336579`, `51517219728`, and `51515885463`.

### 22.2 Draft PR `#9` — Neon Agent Skills Refresh (`chore/neon-skills-refresh` @ `9f893c7`)
- Upgraded Node.js to `22.24.0`; refreshed 7 Neon skills + `39` `references/*.md` + `skills-lock.json` v2 (`47` files, zero app/DB changes).
- **CI Run [`51583390563`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51583390563):** **`3/3` GREEN** — `verify` (`1m25s`), `pg-verify` (`2m1s`), `browser-verify` (`2m5s`); `pg-staging` & `release` skipped.

### 22.3 Draft PR `#10` — Slices 1–5 Integration & Hardening (`feat/slices-1-5-integration` @ `41def59` code)
- Integrated Slices 1–5 (`5be2d27`, `4747a23`, `66fe13e`, `ea141c7`, `c3aa0c6`), `7fdd7a7` (`153 × 8` `authz-matrix` + 38-migration rollback drill), `da9496d` (`PRIVACY_OFFICER` mandatory MFA grace + non-empty `PatientCondition` / `hims_app` Slice 4 rollback guard checks), and `41def59` (removed mutable `PatientCondition` & `ActiveMedication` from `APPEND_ONLY_TABLES` in `scripts/verify-pg-objects.ts` & `scripts/check-invariants.ts`, caught by initial PG 18 run `51583394818`).
- **CI Run [`51584682423`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51584682423) (`41def59`):** **`4/4` GREEN** — `verify` (`1m19s`, `58/58` Vitest / `273/273` tests, `audit:deps`), `pg-verify` (`2m42s`, `38` migrations, PG 18 RLS/concurrency Pass 1 & 2, disposable rollback + forward-reapply drills), `browser-verify` (`2m18s`, Playwright E2E/Hindi/WCAG/Track 3 + post-E2E invariants), `onprem-docker-verify` (`2m32s`, non-root standalone container smoke test + fail-closed DB loss); `pg-staging` & `release` skipped.
- **Vercel Preview:** Deployment on `da9496d` succeeded (`41def59` skipped via `vercel-ignore-build.sh` as scripts-only); external Preview probes returned SSO-protected `text/html` (`200`), keeping Deployment Protection enforced (zero bypass secrets restored).

### 22.4 Isolated Neon `himss2-dev` (`36 → 38`) & `production` Untouched Check
- **`himss2-dev` (`br-lucky-queen-avvzdh6e`):** Applied `#37` (`20270109000000_slice3_granular_user_roles`, LF SHA-256 `ebf2e854...`) and `#38` (`20270110000000_slice4_ehr_documents_lifecycle`, LF SHA-256 `9f471e94...`) atomically via `Neon/run_sql_transaction` (`23/23` statements). Verified `migrations_applied=38`, `forced_rls_tables=58`, `immutability_triggers=21`, `user_roles={ADMIN,RECEPTION,DOCTOR,NURSE,PHARMACIST,LAB_TECH,BILLING_CLERK,PRIVACY_OFFICER}`, `bad_patdoc_grants=0`, `audit_reader_slice4_grants=0`, `AuditLog` (`229` rows, `last_seq=hwm_seq=1881`), and `hims_app` (`rolbypassrls=false`, `rolsuper=false`, `0` rows unset across `PatientCondition`, `ActiveMedication`, `PatientDocument`, and `MentalHealthNote`).
- **`production` (`br-snowy-mountain-avv99u0g`):** Verified untouched — `prod_migrations=16` (`20261219030000_prevent_audit_seq_rewind`), `prod_patients=4`, `prod_no_mh_note=true`, `prod_no_pat_doc=true`.

---

## 23. `REALITY FIRST v1.0.8`, Slices 6–17 (`#39`–`#50`) & `himss2-dev` `43 → 50` (`2026-12-26 IST`)

> **Release Boundary (Three Separate Statuses):**
> - **Engineering:** **`CI-VERIFIED`** on Draft PR [`#14`](https://github.com/HarshkumarG007/HIMSS/pull/14) (`feat/reality-first-transparency` @ `5fb14d5`).
> - **Clinical Validation:** **`UNVALIDATED`** (`CH-01`–`CH-17` pending practicing-clinician sign-off).
> - **Production Readiness:** **`FAIL` / `HARD RELEASE HOLD`** (`RB-01`–`RB-10` open, placeholder contact `configure-before-public-launch@example.invalid`, `main` @ `d659aed` & `release/production` @ `06c03ca` untouched, Neon `production` untouched at `16` migrations).

### 23.1 GitHub Actions CI Runs (`feat/reality-first-transparency`, Real PostgreSQL 18)

| Run ID | Commit | Scope | `verify` | `pg-verify` | `browser-verify` | `onprem-docker-verify` | `release` |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| [`51605182978`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51605182978) | `4736023` | `REALITY FIRST` + `#39`–`#43` | success | success | success | success | skipped |
| [`51826011065`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51826011065) | `0298106` | Slice 16A Hardening (`#44`–`#47`) | success | failure (test pwd typo) | success | success | skipped |
| [`51826997878`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51826997878) | `5fe841b` | Fixed `hims_audit_reader` env/pwd (`#44`–`#47`) | success | success (`20/20`) | success | success | skipped |
| [`51828936829`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51828936829) | `e94e2da` | Slice 16B-1..4 (`#48`–`#49`) | success | success (`20/20`) | success | success | skipped |
| [`51830238260`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51830238260) | `5fb14d5` | Slice 17 Ecosystem (`#50`) — **All Slices 1–17** | **success** | **success (`20/20`)** | **success** | **success** | skipped |

`5fb14d5` run `51830238260` executed clean deployment of `#1`–`#50`, drift/parity check, custom indexes/`CHECK`/triggers, privilege separation + append-only export checks, Pass 1 + Pass 2 unmocked PG 18 concurrency/security suites (`33` PG test files), `AuditExport` reconciliation, offline Ed25519 hash-chain audit verification, credential hygiene, and disposable rollback integrity drills.

### 23.2 Verified Repository Footprint (`5fb14d5`)
- `50` SQL migrations · `98` Prisma models · `96` `ENABLE+FORCE ROW LEVEL SECURITY` tables · `33` custom triggers · `25` append-only ledgers.
- `182` API `route.ts` files · `258` HTTP handler entries × `8` roles (`tests/integration/authz-matrix.test.ts`) · `39` domain services (`src/services/`).
- `33/33` × `5`-language staff navigation (`EN`/`HI`/`MR`/`BN`/`TA`) · `REALITY FIRST v1.0.8` · `71/71` Vitest files (`318/318` tests).

### 23.3 Isolated Neon `himss2-dev` (`43 → 50`) & `production` Untouched Check
- **Pre-migration zero-compute backup branch:** `himss2-dev-pre-s11to17-20261226` (`br-empty-wind-av1ut3iw`, `parent_lsn: "0/4B67368"`, `current_state: "ready"`, `compute_time_seconds: 0`, ₹0).
- **Applied atomically via `Neon/run_sql_transaction` with verified SHA-256 `_prisma_migrations` checksums on `br-lucky-queen-avvzdh6e` (`himss2-dev`):**
  - `#44` `20270116000000_slice11_14_complete_prototype` (`6ed813b3...dad2d`)
  - `#45` `20270117000000_slice15_ai_assist_and_progression` (`119e36d5...e02ea`)
  - `#46` `20270118000000_slice16a_safety_continuity` (`724eff6d...35391`)
  - `#47` `20270119000000_slice16a_hardening` (`a1f46d2f...0fc53`)
  - `#48` `20270120000000_slice16b_affordability` (`d198cbdf...3897`)
  - `#49` `20270121000000_slice16b_emergency_ops` (`32f90f15...7d9c2`)
  - `#50` `20270122000000_slice17_rural_incidents_sharing_thota` (`c293e3ea...2015`)
- **Trigger-function `REVOKE ALL` applied** from `PUBLIC`, `hims_app`, and `hims_audit_reader` for `prevent_signed_medrec_mutation`, `enforce_clinical_alert_lifecycle`, `enforce_emergency_transfer_lifecycle`, `enforce_share_grant_lifecycle`, and `enforce_organ_referral_lifecycle`.
- **Live catalog verification (`himss2-dev`):** `applied_count=50`, `latest_migration=20270122000000_slice17_rural_incidents_sharing_thota`, `force_rls_tables=96` (`total_public_tables=99`), `custom_trigger_count=33`, `hims_app` (`rolsuper=false`, `rolbypassrls=false`, `rolcanlogin=true`, `0` `UPDATE`/`DELETE`/`TRUNCATE` grants on all `25` append-only tables, `INSERT,SELECT` on `IcuFlowsheetEntry`, `ImmunizationRecord`, `ClinicalAlertEvent`, `ClinicalIncident`, `INSERT,SELECT,UPDATE` on the other `18` `#44`–`#50` tables), `hims_audit_reader` (`SELECT` strictly on `AuditExport` and `AuditLog`), and `app_exec=false` / `reader_exec=false` on all `5` new trigger functions.
- **Neon `production` (`br-snowy-mountain-avv99u0g`):** Verified untouched — `applied_count=16`, `latest_migration=20261219030000_prevent_audit_seq_rewind`.

---

## 24. Tier 1 Hardening, PR `#14` Merge (`v0.5.0-tier1-prototype`), Branch Consolidation & `himss2-dev` `50 → 51` (`2026-12-26 IST`)

- **GitHub Repository Consolidation (`18 → 2` branches, `7` tags):**
  - Safely pruned `15` merged local + remote branches (`0` unique commits ahead of `origin/main` or `55f465b`).
  - Confirmed read-only in GitHub `production` environment (`31297078272`, `Required reviewer: HarshkumarG007`, branch rule `main`): **`"This environment has no secrets."`** (`MIGRATION_DATABASE_URL` absent) and `"This environment has no variables."`.
  - Marked PR [`#14`](https://github.com/HarshkumarG007/HIMSS/pull/14) Ready for review and merged via **Create a merge commit** → **`bcbae483f73b200db69b35fda932563d296ff9f0`** (parents `d659aed` and `55f465b`, empty diff vs `55f465b`), pushed annotated tag **`v0.5.0-tier1-prototype`**, and deleted `feat/reality-first-transparency` (remote + local). Remaining branches: **`main`** (`bcbae48`) and frozen **`release/production`** (`06c03ca`, Vercel Production Branch).
- **CI Verification (`main` run [`51852362250`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51852362250) @ `bcbae48`):** `verify` **success**, `pg-verify` **success**, `browser-verify` **success** (incl. `verify_slices6_17_ui.py` across `375`/`768`/`1280px` & 5 `/print/*`), `onprem-docker-verify` **success**, `tauri-rust-verify` **success** (`cargo test --locked`), `pg-staging` skipped, `release` `waiting` (protected by required reviewer; `MIGRATION_DATABASE_URL` absent).
- **Isolated Neon `himss2-dev` (`50 → 51`) — Migration `#51` (`20270123000000_slice17_shared_record_redeem_rpc`):**
  - Applied atomically via `Neon/run_sql_transaction` with SHA-256 checksum **`74b7c2136220ec6d22fb02d480ec6483f82cec16ff123312611c221b97ea1f96`**.
  - Live catalog verification (`br-lucky-queen-avvzdh6e`): `applied_count=51`, `force_rls_tables=96` (`99` total public tables), `hims_app_bypassrls=false`, `prosecdef=true`, `proconfig=["search_path=public, pg_temp"]`, `app_exec=true`, `reader_exec=false`, `public_exec=false`, `invalid_probe_rows=0`, `zero_hash_probe_rows=0`.
  - Neon `production` (`br-snowy-mountain-avv99u0g`) verified untouched at `16` migrations (`20261219030000_prevent_audit_seq_rewind`).
- **Footprint (`bcbae48`):** `51` SQL migrations · `98` Prisma models · `96` `FORCE RLS` · `33` triggers · `25` append-only · `183` `route.ts` files / `259` HTTP handler entries × `8` roles · `40` domain services · `73/73` Vitest (`325/325` tests) · `34` PG test files · `REALITY FIRST v1.0.10`.

---

## 25. Tier 2 Hardening, PR `#15` Merge (`v0.6.0-tier2-prototype`) & `docs/openapi.yaml` Parity Sync (`2026-12-26 IST`)

- **Stale Release Gate Rejected:** On `main` run [`51852362250`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51852362250) (`bcbae48`), the waiting `production` / `release` review gate was **rejected** (never approved) with hold note.
- **PR `#15` (`feat/tier2-hardening` @ `cbbc2c4` → `main`):**
  - Pre-merge CI run [`51854109609`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51854109609): `verify` **success**, `pg-verify` **success**, `browser-verify` **success**, `onprem-docker-verify` **success**, `tauri-rust-verify` **success** (`pg-staging`/`release` skipped).
  - Merged via **Create a merge commit** → **`675acdce26ef9017c0c9f3fd9edd4dd0144690bb`** (parents `bcbae48` and `cbbc2c4`, empty diff vs `cbbc2c4`), pushed annotated tag **`v0.6.0-tier2-prototype`**, deleted `feat/tier2-hardening` (remote + local). Repository: **`2` branches** (`main` @ `675acdc`, `release/production` @ `06c03ca`) and **`8` tags**.
- **Scope (`v0.6.0` + `v1.0.11` sync):** SHA-256 export integrity headers (ASCII-safe), complete OpenAPI 3.1 (`182` non-catchall routes / `254` ops) + generated static `docs/openapi.yaml` drift test, persistent AES-256-GCM ciphertext-only IndexedDB field draft vault, 5-language public patient access (`EN`/`HI`/`MR`/`BN`/`TA` draft translations), and `README.md` sync. Zero DB migrations (`himss2-dev` at `51`; Neon `production` untouched at `16`).
- **Footprint (`675acdc`):** `77/77` Vitest (`335/335` tests) · `34` PG test files · `183` `route.ts` / `259` HTTP handlers × `8` roles · `40` domain services · `0` legacy UI `HIMSS` labels · `REALITY FIRST v1.0.11`.
