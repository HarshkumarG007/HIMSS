# Development Roadmap (`task.md`)

**Author:** Harsh Kumar Gupta (`HarshkumarG007`) — HIMSS Portal

## PHASE 1 — PROJECT UNDERSTANDING

- [x] Inspect project baseline & architecture goals — `Completed`
- [x] Review dependencies and local toolchain — `Completed`
- [x] Audit documentation — `Completed`
- [x] Identify existing functionality — `Completed`
- [x] Identify technical risks — `Completed`

## PHASE 2 — REQUIREMENTS AND WORKFLOWS

- [x] Analyze clinical & operational requirements (`PRD.md`) — `Completed`
- [x] Define user roles (`ADMIN`, `RECEPTION`, `DOCTOR`) — `Completed`
- [x] Define patient journey — `Completed`
- [x] Define appointment workflow — `Completed`
- [x] Define consultation workflow — `Completed`
- [x] Define admission workflow — `Completed`
- [x] Define billing workflow — `Completed`
- [x] Define discharge workflow — `Completed`

## PHASE 3 — ARCHITECTURE AND DATABASE

- [x] Finalize technology stack (`Next.js + TypeScript + Tailwind + Prisma + PostgreSQL + npm`) — `Completed`
- [x] Design database schema (`database.md`) — `Completed`
- [x] Define relationships & partial unique indexes — `Completed`
- [x] Define API structure (`api.md`) — `Completed`
- [x] Define authentication & role permissions (`security.md`) — `Completed`
- [x] Define business rules (`rules.md`, `decisions.md`) — `Completed`

## PHASE 4 — UI/UX DESIGN

- [x] Design UI system & layout (`design.md`) — `Completed`
- [x] Design dashboard & navigation — `Completed`
- [x] Design patient registration & patient records — `Completed`
- [x] Design appointments & doctor consultation — `Completed`
- [x] Design admission & ward/bed management — `Completed`
- [x] Design billing, payments & discharge — `Completed`
- [x] Design responsive layouts — `Completed`

## PHASE 5 — PROJECT FOUNDATION

- [x] Initialize Git repository, `.gitignore`, and `origin` remote — `Completed`
- [x] Initialize Next.js + TypeScript + Tailwind CSS project via `npm` — `Completed`
- [x] Create `.env.example` and `docker-compose.yml` — `Completed`
- [x] Configure `.env` & verify live PostgreSQL connection (`prisma migrate deploy && prisma db seed`) — `Completed` (Neon Postgres `raspy-fire-63347580`)
- [x] Implement Prisma schema, SQL migration (with partial unique indexes), Prisma Client & `seed.ts` — `Completed`
- [x] Configure authentication (`bcryptjs` + `jose` cookie), `proxy.ts` & RBAC guards — `Completed`
- [x] Configure API error handling & Zod validation — `Completed`
- [x] Configure testing (`vitest`), `/api/health`, `/api/auth/*`, and `/login` shell — `Completed`

## PHASE 6 — CORE DEVELOPMENT

- [x] Implement authentication & role-aware app shell (`AppShell`, `Login`, `Logout`) — `Completed`
- [x] Implement user management (`ADMIN` API & `/users` UI) — `Completed`
- [x] Implement patient management, UHID generation & profile timeline (`/patients`, `/patients/[id]`) — `Completed`
- [x] Implement doctor management (`/doctors`) — `Completed`
- [x] Implement appointments & slot conflict guard (`/appointments`) — `Completed`
- [x] Implement consultations & prescriptions (`/consultations`) — `Completed`
- [x] Implement wards, beds & IPD admissions with transaction-safe allocation (`/wards`, `/admissions`) — `Completed`
- [x] Implement billing (integer paise) & payment tracking (`/billing`, `/billing/[id]`) — `Completed`
- [x] Implement discharge validation (dues block / audited Admin override) & bed release (`/discharges`) — `Completed`
- [x] Implement live dashboard, searchable/filterable report & audit logs (`/dashboard`, `/reports`, `/audit-logs`) — `Completed`

## PHASE 7 — INTEGRATION

- [x] Connect frontend forms/tables to REST APIs — `Completed`
- [x] Verify end-to-end 8-step workflow against live PostgreSQL instance (`npm run verify:e2e`) — `Completed`
- [x] Verify business rules & RBAC state transitions via automated service/API tests — `Completed`

## PHASE 8 — TESTING

- [x] Unit tests (UHID, billing math, decimal parsing, IST helpers, DB safety guards, permission matrix, Zod validation, password/JWT/RBAC helpers) — `Completed`
- [x] Service/API integration, security & concurrency tests (route-scan auth audit, `no-store` headers, `.strict()` unknown-key blocking, zero `passwordHash` leaks, `Bill -> Admission -> Bed` row locks, race-condition bed/payment/slot tests, rollback integrity) — `Completed`
- [x] Database & billing invariant script (`npm run verify:invariants`) — `Completed`
- [x] Guarded seed/demo reset helper (`prisma/seed-data.ts`, `src/lib/db-safety.ts`, `scripts/reset-demo.ts`) — `Completed`
- [x] Browser UI & responsive E2E smoke test — `Completed` (headless `chrome.exe` + Playwright across `51` viewport/role runs, computed WCAG `oklch` contrast, `ConfirmModal` focus trap, `>=24px` target sizes, debounce/`AbortController`, and revoked-session redirects in `dce7f80`, `897e7b7`, `9290396`)
- [x] Author portfolio-grade `README.md`, ASCII architecture, Mermaid workflows, and ADR journal — `Completed`
- [x] Live walkthrough guide & verification checklist ([submission.md](submission.md)) — `Completed`
- [x] Additive SQL `CHECK` constraints migration (`20261216000000_financial_check_constraints`), security HTTP headers (`next.config.ts`), and Batch C clinical UX upgrades (`BedPickerBoard`, `JourneyRail`, accessible `StatusBadge` icons, `LoadingSkeleton`, Escape/confirmation & override counter) — `Completed`
- [x] Stage D + Phase E1 + Gates 2–4 remediation (`98aaf3a`–`bdde797`): `6` additive SQL migrations, centralized `assertPermission` across `9` services, atomic PostgreSQL `LoginAttempt`, NFKC `pg_advisory_xact_lock` patient dedup, `Consultation` locking & `authoredByUserId`, `INT4` overflow guards, Gate 3 `EXPLAIN`-verified indexes & bounded pagination, `DashboardAuthProvider` + debounced `AbortController` search, headless Chrome WCAG/responsive fixes, `15` Vitest files (`91` tests) + `3` real-PostgreSQL suites (`27` tests) + `postgres:18` CI — `Completed`

## PHASE 9 — DEPLOYMENT

- [x] Create & rename Vercel project (`himss-portal`) linked to `HarshkumarG007/HIMSS` & configure `AUTH_SECRET` — `Completed`
- [x] Provision & link Neon PostgreSQL (`raspy-fire-63347580`), apply `prisma migrate deploy` & `prisma db seed` — `Completed`
- [x] Sync Neon `DATABASE_URL` to Vercel (`Production` & `Preview` Secret) & deploy (`dpl_8FfjC8d693Kx5Pyht8RaTTwtTEpQ`) — `Completed`
- [x] Verify live `/api/health` (`200 OK`, `db: "connected"`) and `/login` (`200`) on `https://himss-portal.vercel.app` — `Completed`
- [x] Verify complete 8-step patient journey + security/override on `https://himss-portal.vercel.app` (`npm run verify:e2e`) — `Completed`

## PHASE 10 — PORTFOLIO POLISH & LAUNCH

- [x] Push clean GitHub repository (`https://github.com/HarshkumarG007/HIMSS`) — `Completed`
- [x] Finalize `README.md` with architecture diagrams, ADR journal, setup & demo credentials — `Completed`
- [x] Finalize API documentation (`docs/api.md`, `docs/openapi.yaml`, `docs/postman_collection.json`) — `Completed`
- [x] Capture live showcase screenshots (`docs/screenshots/01..07_*.png`), embed in `README.md`, and author timed walkthrough script & submission draft (`docs/submission.md`) — `Completed`
- [x] Record automated silent walkthrough video (`docs/walkthrough/himss-demo-walkthrough.mp4`, `1m54s`, `2.08 MB`, embedded English `.srt` subtitles) — `Completed (optional human voiceover & external upload URL pending in docs/submission.md)`

## PHASE 11 — PORTFOLIO EXCELLENCE (MILESTONE 01+)

- [x] Milestone 01: Payment `Idempotency-Key` + SHA-256 `requestHash`, `20261217030000_payment_idempotency` additive migration, SQL `CHECK`s, UI retry key anchoring (`billing/[id]/page.tsx`), permanent ledger-tied retention, `17` Vitest suites (`99` tests, incl. deterministic `P2028` recovery) + `4` PostgreSQL suites (`34` tests), and [PAYMENT_IDEMPOTENCY.md](finance/PAYMENT_IDEMPOTENCY.md) — `Completed`
- [x] Milestone 02 (Stages 2–4 Security & DR): Three-role PostgreSQL privilege separation (`neondb_owner`, `hims_app`, `hims_audit_reader`), `20261217040000_privilege_separation_audit_guard` hardening `prevent_audit_log_mutation()`, `privilege-separation.sql` & `rollback-privilege-separation.sql`, `verify:privileges`, [DATABASE_PRIVILEGE_SEPARATION.md](security/DATABASE_PRIVILEGE_SEPARATION.md), [POSTGRES_PERMISSION_MATRIX.md](security/POSTGRES_PERMISSION_MATRIX.md), [DISASTER_RECOVERY.md](operations/DISASTER_RECOVERY.md) (executed snapshot restore, repeatability & rollback drills), structured `[DB_SECURITY_ALERT]` / `[DB_CONNECTIVITY_ALERT]` logging, `18` Vitest files (`101` tests) + `5` PG files (`39` tests), and controlled Stage 4 production cutover — `Completed`
- [x] Milestone 03 (Tamper-Evident External Audit Exports): Deterministic canonical JSONL exporter (`hims_audit_reader` strictly), SHA-256 `(createdAt, id)` chain + `Ed25519`/`HMAC-SHA256` external signatures, offline zero-DB verifier (`npm run audit:verify`), CI `pg-verify` drill, `audit-export.test.ts` + `audit-export.pg.test.ts`, [AUDIT_EXPORT_VERIFICATION.md](security/AUDIT_EXPORT_VERIFICATION.md), `ADR-019`, expanding total suite to `25` files / `145` tests (`105` Vitest + `40` PG) — `Completed`
- [x] Milestone 04 (Performance Laboratory): Grafana `k6` script ([himss-load.k6.js](../tests/perf/himss-load.k6.js)) + zero-install stepped load & PG telemetry runner ([perf-lab.ts](../scripts/perf-lab.ts), [run-local-perf-harness.ts](../scripts/run-local-perf-harness.ts), [perf-metrics.test.ts](../tests/unit/perf-metrics.test.ts)), isolated PG 18.6 `10 -> 150` VU benchmark (`24,759` reqs, `514.51`–`391.35` RPS, `0.00%` `5xx`, `50`-way idempotency & `30`-way bed `NOWAIT` storms, post-load invariants & `7,415`-record offline audit verify), and [PERFORMANCE_LAB_REPORT.md](performance/PERFORMANCE_LAB_REPORT.md) (`26` suites / `147` tests) — `Completed`
- [x] Milestone 05 (Architecture Walkthrough & Interview Guide): Authored `50` source-backed technical questions & answers across system architecture, DB scaling bottlenecks, concurrency/idempotency, integer-paise financial invariants, privilege separation, audit exports, DR drills & honest threat boundaries in [ARCHITECTURE_INTERVIEW_GUIDE.md](interview/ARCHITECTURE_INTERVIEW_GUIDE.md) — `Completed`
- [x] Vercel Function Storage Optimization (`ADR-020`): Extracted Prisma-free [`session-token.ts`](../src/lib/session-token.ts) for [`src/proxy.ts`](../src/proxy.ts) (`_middleware` `32.25 MB × 8` -> `0.24 MB × 8`, total deploy `323.12 MB -> 67.03 MB`), added [`middleware-trace-safety.test.ts`](../tests/unit/middleware-trace-safety.test.ts), configured Vercel Ignored Build Step ([`vercel-ignore-build.sh`](../scripts/vercel-ignore-build.sh)), and pruned stale historical deployments safely — `Completed`
- [x] Lock-Free Sequence Allocation (`ADR-021`): Migrated `UhidCounter` / `BillCounter` hot-path `UPSERT` locks to PostgreSQL `nextval('"uhid_seq"')` / `nextval('"bill_seq"')` (`20261218000000_sequence_lock_free_counters`), enforced `USAGE, SELECT`-only grants for `hims_app` (zero `setval` rewind), re-benchmarked Performance Lab (`50`-VU lock waits `30 -> 3`, `p99` `1,195.14ms -> 264.64ms`, `0%` `5xx`), verified `27` suites / `150` tests (`110` Vitest + `40` real PG), and drafted showcase/outreach notes ([`SHOWCASE_OUTREACH.md`](SHOWCASE_OUTREACH.md)) — `Completed`
- [x] Admin UI/API Audit Export (`ADR-023`) & Rust-Free Prisma `7.10.1` Driver-Adapter Migration (`ADR-022`): Added `GET /api/audit-logs/export`, `/audit-logs` Export Panel + client WebCrypto SHA-256 verification, upgraded to `prisma@7.10.1` + `@prisma/adapter-pg@7.10.1` + `pg@8.23.1` + `prisma.config.ts` (`moduleFormat = "cjs"`, zero `.node` query-engine traces), fixed `42804` timestamp casts, `driverAdapterError` `P2002` extraction, sequential `tx` updates, IPv4-first DNS, `sslmode=verify-full`, & cloud `transactionOptions`, verified against local PG 18.6 (`10->150` VUs, `0%` `5xx`), `audit-staging` (`40/40` PG tests + live HTTP), and `157` total automated tests (`23` Vitest / `117` + `6` PG / `40`) — `Completed`
- [x] Batch 1 Correctness Hardening (`ADR-024`) & `postinstall` Guard: Decoupled `GET /api/audit-logs/export` from `AuditLog` into append-only `AuditExport` + `AuditLog.seq` `IDENTITY` (`2000/5000` keyset pagination, `BigInt`-safe `listAuditLogs` projection, `level` + `--require-signature`), eliminated in-TX `25P02` aborts via `INSERT ... ON CONFLICT DO NOTHING` in `billing-service.ts` / `ward-admission-service.ts`, added `PaymentStatus.NO_CHARGE` + `409 NO_BILL_ITEMS` discharge gate + `409 CREDIT_BALANCE_REQUIRES_REFUND` refund guard, replaced `UhidCounter`/`BillCounter` with per-year `uhid_2026..2035_seq`/`bill_2026..2035_seq` + `SECURITY DEFINER` `next_uhid_seq(int)`/`next_bill_seq(int)`, added `"postinstall": "prisma generate"`, and verified all `31` suites / `167` tests (`24` Vitest / `122` + `7` PG / `45`), staging E2E under `hims_app`, and controlled production cutover — `Completed`
- [x] Increment 1 Security, Property, Pool Hardening & R1–R8 Closure (`ADR-025`): Added `fast-check` integer-paise & `NO_CHARGE` property suite (`money-property.test.ts`), exhaustive `41`-handler `authz-matrix` parity + red-test, bare `ON CONFLICT DO NOTHING` collision recovery, `99,999` cap & `2035` headroom guards, protocol-gated `__Host-` cookies, React-cached `DOCTOR`-only join, failing-closed expiring `audit:deps` allowlist, `MAX_BOOKING_HORIZON_DAYS = 90`, `relationJoins` + in-TX `fetchFullBill(tx)` (`8`-way burst peak `10 < 16`, `max: 24` belt, `5s` timeout, `5/5` streak), single-fork direct-endpoint PG config (`CC-01` `2..89d`, randomized `gate3` slot probe), R1–R8 (`verifyPageSet`, Zod `INT8` cursor `400`, `3000` cap, `reltuples` tail, `20261218030000` `AuditExport` `SELECT` + `UPDATE`/`DELETE` ACL test, `verificationCommand` + `--allow-unsigned` docs, `finally`-purged `verify:audit-scale`, `scripts/cutover.sh`, inverted `pg-verify` 2x `test:pg` + nightly `pg-staging`), verified `35` suites / `182` tests (`28` Vitest / `135` + `7` PG / `47`) — `Completed`
- [x] Increment 2 Ledger Refunds, Atomic Login Reservation, Serialized DB Hash-Chain Trigger & Browser E2E CI (`ADR-026`): Added `PaymentKind` (`PAYMENT`/`REFUND`, `20261219000000`), `ADMIN` `payments:refund` (`POST /api/bills/[id]/refunds`) + Admin UI card, `Payment_refund_reason_required` CHECK & item-removal refund recovery; atomic `reserveLoginAttempt` pre-check before `User`/`bcrypt` lookup; `AuditChainState` + `SECURITY DEFINER` `trg_audit_log_seal_chain` (`20261219010000`, `20261219020000` serialized `NEW."seq"` inside `FOR UPDATE` lock, `20261219030000` non-rewinding sequence sync, `COLLATE "C"` `canonicalize_jsonb`, `pg_catalog.sha256`) verified across `8`-way `hims_app` barrier (`3x` `increment2.pg.test.ts` + `2x` full `8`-suite/`50`-test PG runs), green CI run `50368591953` (`692ea8f`), PITR restore drill (`restore-drill-inc2-20261219`, `1m7s`), and production rollout (`16` migrations, `32` hashes, `8` checkpoints, `/api/health` `200`) — `Completed`
- [x] Milestone 06 Stage B — Sprint 1 Security Hardening (`ADR-027`): Remediated single-IP global lockout DoS (`MIN_DISTINCT_IPS_FOR_EMAIL_LOCK = 2`), strict Vercel/opt-in `extractClientIp`, DB-backed `enforceActorRateLimit` (`audit_export` `10/60s`, `reports_overview` `30/60s`), timing-safe `DUMMY_PASSWORD_HASH`, JSON `404` catchall (`/api/[...catchall]/route.ts`, `47` handlers / `31` files), HSTS/COOP/CORP headers, fail-closed `AuditExport` checkpoint persistence, streamed `readJsonBody` byte caps (`4 KB`/`64 KB`, `0` raw `request.json()` calls), strict integer `parseListPagination`, `docs/VERIFICATION.md`, green CI run `50373480798` (`e12f8a3`), Vercel `READY`, and live prod smoke checks — `Completed`
- [x] Milestone 06 Stage C — Strict CSP Nonces (`ADR-028`), AXTree Audit, Compliance Pack, Branch Cleanup & Demo Video: Moved CSP to per-request Web Crypto nonces in `src/proxy.ts` (zero `'unsafe-inline'`, `'strict-dynamic'`, `default-src 'none'` on `/api/*`, `force-dynamic` `layout.tsx`), verified `0` `securitypolicyviolation` events + CDP `Accessibility.getFullAXTree` landmarks/names in Chromium (`HIMS-2026-01355`), added [ENTERPRISE_READINESS_CHECKLIST.md](compliance/ENTERPRISE_READINESS_CHECKLIST.md), deleted temporary branch `restore-drill-inc2-20261219` (`br-aged-moon-avq1tk3q`), and recorded `1m54s` captioned `1280×800` MP4 walkthrough (`docs/walkthrough/himss-demo-walkthrough.mp4`) — `Completed`

## PHASE 18 — HIMSS 2.0 (`feat/himss-2-clinical-foundation` @ `fde536a`, PR `#1` CI `3/3` GREEN — PROD VERDICT: `FAIL` / `HARD HOLD`)

- [x] Phase 17 Multi-Tenant RLS & Slices A–E (`ADR-029`–`ADR-031`, `a69489d` → `1ef2bef`): `Organization -> Facility -> Department -> FacilityMembership`, `37` forced-RLS tables, OPD scheduling/capacity, atomic token & hybrid queue engine, kiosk/remote/display/tracker EN/HI access ecosystem, Patient 360°, deterministic allergy/vital screening, append-only amendments, non-destructive merge, waitlist — `Completed`
- [x] Phases 17.1–17.3-D Hardening (`440e2a0` → `3f4eb11`): Doctor care-relation auth, replay-proof allergy `conflictDigest`, clinical-review unmerge, single-tx waitlist accept/consultation completion, tenant-bound Audit Chain v2 (preserving v1 history), `FOR SHARE` merge locks, cross-org `updateUser` RPC, atomic cancel sync, DB-backed HMAC OTP binding (zero `"000000"` prod bypass), `APP_ORIGIN` allowlist, `COOKIE_SECURE=true`, TRAI-DLT/WhatsApp adapter contracts & `NotificationConsent` — `Completed`
- [x] Independent Audit & Batches E1–E2.2 (`7e977cd` → `8c8e719`): Remediated `1` Critical (`E-C01`), `13` High (`E-H01`–`E-H12b`), plus Medium/Low hygiene (`27` migrations total, `103` HTTP handlers in `76` `route.ts` files), durable booking notification outbox, cron `207`/`503` health, and `GET/POST /api/notifications/consent` allowlist enum + canonical 10-digit Indian mobile validation — `Completed`
- [x] Batches E3-A–E3-E.1 & CI Closure (`6bd94aa` → `f3acebc` → `fde536a`): Loopback perf validation (`AuditChainState` retained at `1,771–1,922` TPS), server `X-Expected-Facility-Id` (`409 FACILITY_CONTEXT_CHANGED`), `NEXT_PUBLIC_ENABLE_DEMO_LOGIN` gate, stale `CALLED` UTC auto-hold (`#15`), advisory-locked waitlist offers (`#16`), immutable payment replay (`#24`), `12/12` Hindi responsive E2E (`#30`), `12/12` sequential rollback SQL drill (`#36`), facility-scoped `updateUser` (`E-M06`), `E-M13` care-relation alignment, zero expiring PG test dates, constant-memory `O(batch)` disk-streaming audit exporter (`E-M04`), `0.1 Cel`/`0.1 cm` tenths + adult-only disclosure + pediatric `<18y` banner (`E-M11`), `mysql2@3.27.0` override (`GHSA-f763-mv98-7rv9`), CI tenant-scope `audit:export` & `/consultations` re-click deadlock fix — **Draft PR `#1` CI run `51244820858`: `verify`, `pg-verify`, `browser-verify` `3/3` GREEN** — `Completed`
- [x] Stacked `ADR-032` HIC Proposal (`docs/adr-032-hic-proposal` @ `dd32da9`, Draft PR `#2`): `3` docs files (`+142/-0`) — `ADR-032` `PROPOSED`, fenced `CH-08`–`CH-17` `UNVALIDATED`, `PHASE_18_HIC_ACCEPTANCE.md` (zero implementation yet) — `Completed (Docs Only)`
- [x] Phase A Containment & Secret Hygiene (`2026-12-23`): GitHub `MIGRATION_DATABASE_URL` absent; Vercel Production Branch decoupled `main` → `release/production` (`06c03ca`); GitHub `protect-main` ruleset & `production` reviewer active; Preview `DATABASE_URL` isolated to `himss2-dev`; **Stages 1–10 secret rotation `PASS`** (`9/9` live Neon roles rotated; `pre-increment2-20261219` unmounted/no compute; `AUTH_SECRET` split to separate `sensitive` rows; `PHONE_HASH_SECRET`/`OTP_HASH_SECRET` added on Preview; `0` `readable-secret`; local `.env` blanked; Vercel bypass & Shareable Link removed/revoked) — `Completed`
- [x] Gate 3 (Option A) Isolated PITR Recovery Drill (`dr-gate3-20261223`, `2026-12-23`): `16→27` migrations + `apply-privilege-separation.ts` (without `--create-local-roles`) + all `5` DB checks + streaming `hims_audit_reader` Ed25519 export + zero-DB offline & tamper verify (`RTO ~17.3s` ready / `4m 00.2s` verified, `RPO 0s` vs `2026-12-23T04:56:06Z` `parent_lsn: 0/25D6B30`); temp branch deleted & `snap-fancy-fire-avkssov1` preserved — **`PITR PASS` / Snapshot-based restore `UNVALIDATED`** (`free_v3` `1/1` cap `HTTP 422`)
- [x] Gate 4 Live Audit & ₹0 Buyer-Ready Go-Live Kits (`2026-12-23`, strict ₹0 policy until hospital purchase): Verified Neon `free_v3` `HTTP 422` protected-branch rejection & **`Neon/list_regions` zero-India-region catch**; authored [clinician-walkthrough-kit.md](operations/evidence/06-clinical/clinician-walkthrough-kit.md), [vapt-scope-sheet.md](operations/evidence/01-vapt/vapt-scope-sheet.md), [deployment-blueprint-and-cost-matrix.md](operations/evidence/04-neon-siem/deployment-blueprint-and-cost-matrix.md), [dlt-whatsapp-dpdp-templates.md](operations/evidence/05-residency-dpdp/dlt-whatsapp-dpdp-templates.md), and [BATCH_E3_RELEASE_RECOVERY_PLAN.md](operations/BATCH_E3_RELEASE_RECOVERY_PLAN.md) (`SECRET_HITS=0`) — `Completed`
- [x] Track 3 / 3.6 Auth, TOTP MFA & P3 Hardening (Draft PR `#4` @ `98ec0f0`, Draft PR `#5` @ `9d858fe`, Draft PR `#6` @ `43a0e4e`, Draft PR `#7` @ `1edd541`): Migrations `#28`–`#32`, versioned AES-256-GCM + HKDF/HMAC MFA, password reset, atomic `F-01`–`F-10` hardening, Six-Gate tracker docs, and `ADR-033` Offline Multi-Platform RFC — all Open Draft (`DO-NOT-MERGE`), `7/7` CI green — `Completed`
- [x] Phases 18–23 HIC, FHIR R4 Prep & Track 1 On-Prem / Zero-PHI PWA / Tauri 2 (Draft PR `#8`, `feat/hic-phases-18-23-and-offline` @ `4ac43ab` code): Additive migrations `#33`–`#36` (`55` forced-RLS tables, `17` append-only tables, `20` triggers, `142` HTTP handlers), CI `release` privilege-separation fix, credential-based capabilities & `BYPASSRLS`-guarded `verify:credentials`, dedicated `FOOD_ALLERGEN_SYNONYMS`, contraindication & conflict flags (never mutates `PrescriptionItem`), restrictive `MentalHealthNote` RLS + `MentalHealthAccessGrant` anti-self-grant CHECK/RLS (zero standing `ADMIN` `SELECT`), pure read-only FHIR R4 bundle (`10*-1.Cel`, `10*-1.cm`, zero MH notes), interactive WCAG-compliant `/hic/*` write forms + Playwright Step `3H`, zero-PHI shell-only `ServiceWorkerRegistrar` + digest-pinned Docker images + compiling Tauri 2 thin client (`cargo check` clean, `icon.ico`), real PG18 `hic-mental-health-rls.pg.test.ts`, disposable HIC rollback drill in CI, independent security review `APPROVE`, **`54/54` Vitest (`254/254` tests)**, **`himss2-dev` upgraded `32 → 36`** (live `hims_app` RLS verified, `production` untouched at `16`), **CI run `51512007019` `7/7` green** — `Completed (Code Complete — Draft DO-NOT-MERGE)`
- [x] Draft PR `#4`–`#8` Consolidation & Safe Merge Checklist ([DRAFT_PR_CONSOLIDATION_CHECKLIST.md](operations/DRAFT_PR_CONSOLIDATION_CHECKLIST.md)) — `Completed`
- [x] Engineering Baseline `v0.3.0-engineering-baseline` (`main` @ `e8c8b37`, `2026-12-24`): Merged PRs `#5` (`02ffe57`), `#7` (`9824390`), `#8` (`e8c8b37`); PRs `#4` & `#6` superseded & commented; `protect-release-production` active (`release/production` @ `06c03ca`); stale waiting `production` release gates rejected on runs `51518336579`, `51517219728`, `51515885463` — `Completed`
- [x] Node `22.24.0` & Neon Agent Skills Refresh (Draft PR [`#9`](https://github.com/HarshkumarG007/HIMSS/pull/9), `chore/neon-skills-refresh` @ `9f893c7`, `47` files, `3/3` CI green run [`51583390563`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51583390563)) — `Completed (Draft DO-NOT-MERGE)`
- [x] Slices 1–5 Integration, `PRIVACY_OFFICER` MFA Hardening & `himss2-dev` `36 → 38` (Draft PR [`#10`](https://github.com/HarshkumarG007/HIMSS/pull/10), `feat/slices-1-5-integration` @ `41def59` code): Docker CI smoke (`onprem-docker-verify`), immutable A4 `/print/*` views, 8-role `UserRole` (`#37`) + `PRIVACY_OFFICER` zero-clinical-read RLS + mandatory MFA grace (`da9496d`), `PatientCondition`/`ActiveMedication`/append-only `PatientDocument` (`#38`), 8-stage `JourneyRail`/zero-PHI intelligence/unified safety summary, `153 × 8` `authz-matrix`, `58/58` Vitest (`273/273`), `APPEND_ONLY_TABLES` CI fix (`41def59`), **CI run [`51584682423`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51584682423) `4/4` GREEN**, `himss2-dev` upgraded `36 → 38` (`58` forced-RLS, `21` triggers, `hims_app` verified, `production` untouched at `16`) — `Completed (Draft DO-NOT-MERGE)`
- [ ] External Paid / Human Release Gates (deferred under ₹0 policy until hospital sale): Gate 1 external VAPT, Gate 2 live TRAI-DLT SMS + WhatsApp DLRs & cron, Gate 3 snapshot-based restore + reviewer sign-off, Gate 4 paid protection/snapshots + `180d` WORM/SIEM + KMS `Ed25519` + alerting, Gate 5 non-Neon India PG18 residency + DPDP Act 2023 + Vercel Pro/on-prem + Windows/macOS code signing & notarization, Gate 6 practicing clinician sign-off on **`CH-01`–`CH-07`** and **`CH-08`–`CH-17`** — **`PENDING (Overall Prod Verdict: FAIL / HARD HOLD)`**
