# Batch E3 — External Release Gate & Hospital-Committee Sign-Off Packet

**Repository:** `https://github.com/HarshkumarG007/HIMSS`  
**Candidate Branch:** `feat/himss-2-clinical-foundation` @ **`fde536a`** (Draft PR `#1`, CI run [`51244820858`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51244820858): `verify`, `pg-verify`, `browser-verify` **`3/3` GREEN**; stacked Draft PR `#2` `docs/adr-032-hic-proposal` @ `dd32da9`, `3` docs files `+142/-0`)  
**Immutable Baseline:** `main` = `06c03ca` · `release/production` = `06c03ca` · tag `v0.1.0-rc.1` = `083dea5` (peels to `06c03ca`)  
**Status Snapshot (`2026-12-23 IST`):** Phase A Containment & Secret Rotation **`PASS`** · Gate 3 Option A PITR Drill **`PASS`** (snapshot-based restore **`UNVALIDATED`**) · Gate 4 live audit confirmed `free_v3` `HTTP 422` protected-branch rejection & **zero Neon India regions** (`Neon/list_regions`) · All 5 ₹0 Go-Live Kits ready under [docs/operations/evidence/README.md](evidence/README.md) · Tracker: [BATCH_E3_RELEASE_RECOVERY_PLAN.md](BATCH_E3_RELEASE_RECOVERY_PLAN.md)  
**Current Overall Release Verdict:** **`FAIL` (`HARD RELEASE HOLD`)** *(Strict ₹0 free-tier policy until hospital sale; do NOT onboard real patient PHI until all 6 external gates below pass with independent evidence.)*  
**Clinical Hazard Status:** **`7 / 7 UNVALIDATED`** (`CH-01`–`CH-07` in [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md); Phase 18+ `CH-08`–`CH-17` remain out of scope)  

> **Scope & Safety Notice:** This packet summarizes the completed local engineering remediation across **Phase 17 (Slices A–E), 17.1, 17.2, 17.3-A–D, and Batches E1–E3-E**, and defines the exact non-software human, vendor, carrier, infrastructure, regulatory, and clinician sign-offs required before **any** real-hospital pilot. Passing automated CI/PostgreSQL/Playwright tests proves *software enforcement on synthetic data* — **never** clinical safety, legal compliance, or carrier delivery readiness.

---

## 1. Engineering Delta Summary (`main` `06c03ca` → `feat/himss-2-clinical-foundation`)

| Metric | Value | Notes |
|---|---|---|
| **Commits Ahead of `main`** | `34` through `93529e2` (`20` pushed @ `8c8e719`, `14` local `6bd94aa..93529e2`) | Clean history (`0` behind `origin/main`); `main` and `v0.1.0-rc.1` untouched |
| **Database Migrations** | `27` total (`16` already on Neon `production`; delta = **`11` migrations `#17–#27`**) | Zero drift (`prisma migrate diff --exit-code`); `12/12` `rollback-*.sql` scripts rehearsed sequentially (`ON_ERROR_STOP=1`) |
| **Forced-RLS Tables** | `37` (`ENABLE` + `FORCE ROW LEVEL SECURITY`) | Fails closed when tenant GUCs unset; `3` intentional non-RLS tables (`AuditChainState`, `LoginAttempt`, `_prisma_migrations`) |
| **PostgreSQL Triggers** | `13` enabled (`tgenabled='O'`) | Includes `trg_audit_log_seal_chain`, `trg_audit_log_immutable`, `trg_audit_log_purge_sync`, and append-only ledger guards |
| **HTTP Route Handlers** | `103` across `76` `route.ts` files | Exhaustive RBAC matrix parity enforced by `tests/integration/authz-matrix.test.ts` |
| **Diff Footprint (`main..93529e2`)** | `229` changed files (per `git diff --name-only main..HEAD`) | Includes Batch E3-E exporter/disclosure/docs commits |
| **CI Test Coverage (Rehearsed Locally on PG 18.6 UTC)** | `43` Vitest suites (`207` tests) · `23` real PG suites (`110` tests: `21` owner + `2` `hims_app`-only) · `2` Playwright Chromium E2E suites (incl. `12/12` Hindi responsive sweep) | Rehearsed cleanly at `93529e2` (`task-12988`, `3m19s`) + `mysql2@3.27.0` override (`AUDIT DEPS OK`) |

### Major Engineering Milestones Delivered on Branch
1. **Multi-Tenant RLS & Role Isolation (`ADR-029`):** `Organization` → `Facility` → `Department` → `FacilityMembership`, `withTenantTransaction()`, fail-closed `ENABLE/FORCE ROW LEVEL SECURITY`, `NOBYPASSRLS` runtime role `hims_app`, read-only `hims_audit_reader`, and hardened `SECURITY DEFINER` RPCs (all pinning `search_path=public, pg_temp`).
2. **Intelligent OPD Scheduling, Queue & Patient Access (`ADR-030`):** Capacity/slot engine, atomic token generation & hybrid anti-starvation priority queue, `KioskDevice` token auth, `/kiosk`, `/book`, `/display`, `/queue/[code]` with EN/HI SSR (`?lang=hi`), auto-hold stale `CALLED` sweep (`#15`, UTC-safe), and advisory-locked waitlist offers (`#16`).
3. **OPD Clinical Safety Foundation (`ADR-031`):** Patient 360°, deterministic allergy/med screening (NFKC/zero-width/hyphen folding, inorganic sulfate exclusion, replay-proof SHA-256 `conflictDigest`), append-only consultation amendments, non-destructive patient merge/unmerge with `FOR SHARE` locking & post-merge review gate (`mergedAt` floored to milliseconds), `DOCTOR` care-relation checks excluding `CANCELLED` appointments (`E-M13`), adult-only vital-sign threshold disclosure + pediatric banner (`E-M11`), and `UCUM_VITALS_UNITS` `"0.1 Cel"` / `"0.1 cm"` tenths alignment.
4. **Production Auth & Consent Hardening (`17.3-D`, `E1–E2.2`):** DB-backed single-use HMAC OTP challenge binding (zero `"000000"` prod bypass), explicit `APP_ORIGIN` allowlist, `COOKIE_SECURE=true` default, atomic OTP/consent/booking tx (`E-H03`), fail-closed missing proxy IP (`E-H04`), durable booking notification outbox + DLQ/cron health HTTP `207`/`503` (`E-H07`/`E-H08`/`E-H11`/`E-H12a`), `GET/POST /api/notifications/consent` with `NOTIFICATION_CONSENT_SOURCES` allowlist enum & canonical 10-digit Indian mobile validation (`E-H09`).
5. **Cross-Tab Facility Isolation, Demo Gate & Audit Export v2 (`17.3-B`, `E3-A.1–E3-E`):** Server-enforced `X-Expected-Facility-Id` (`409 FACILITY_CONTEXT_CHANGED`), `switch-facility` live org/fac/membership/doctor/session-version checks, `NEXT_PUBLIC_ENABLE_DEMO_LOGIN` disabled by default (`@hims.demo` blocked in prod), immutable payment replay receipt (`#24`), facility-scoped `updateUser` with `user.active`-joined `FacilityMembership` `FOR UPDATE` locking (`E-M06`), tenant-bound Audit Hash Chain v2 (preserving v1 history), constant-memory `O(batch)` disk-streaming CLI exporter (`scripts/export-audit-logs.ts`, `E-M04`), and zero expiring test dates across all `23` PG suites.

---

## 2. Known Accepted Technical Boundaries (Documented — Not Hidden Defects)

| ID | Boundary | Status & Rationale |
|---|---|---|
| **`E-M02`** | Cross-tenant `Facility.code` collision returns `404` for ambiguous code | Accepted for single-org pilot; mitigate operationally with unique org-prefixed facility codes (e.g., `ORG1-MAIN`) until org-scoped URL slugs ship. |
| **`E-M08`** | `POST /api/users` returns `409 EMAIL_EXISTS` | Intentionally retained API contract asserted by `security-routes.test.ts` and `e1-remediation.pg.test.ts`; revisit only if multi-tenant SaaS signup opens. |
| **`E-M10`** | Deterministic allergy dictionary covers 6 drug classes (~49 terms) | Screening baseline ONLY — NOT a licensed comprehensive drug-interaction DB (e.g., DrugBank/FDB/CDSCO). Explicit UI disclaimer shown everywhere. |
| **`E-M11`** | Adult-only vital-sign alerts (no pediatric/obstetric curves) | Disclosed in UI + amber `role="alert"` pediatric banner (`ageYears < 18`). Pediatric/obstetric rules require clinical governance + CDS review. |
| **`E-M14`** | `ADMIN` holds clinical-write scopes; `RECEPTION` holds `vitals:write`/`discharge:process` | Confirm exact role matrix against the piloting hospital's Standard Operating Procedures (SOPs) before go-live. |
| **`E-M04` notes** | Uniform `hashVersion` per export manifest; per-file atomic rename (`records.jsonl` → `public-key.pem` → `manifest.json` last); standalone `verify-audit-export.ts` reads file into RAM | CLI **exporter** streams in `O(batch)` constant memory with `fsyncSync`; multi-GB offline **verification** streaming can follow post-pilot if archives exceed RAM. |
| **Multi-facility `updateUser`** | `user_has_other_org_membership` isolates cross-org users; users spanning two facilities inside the *same* org still update global `User` fields | Acceptable for single-facility pilots; scope globally only if same-org multi-hospital admins diverge. |
| **Dev dependency advisory** | `effect <=3.22.0` (`GHSA-7589-6fvf-x4pw`) under dev-only `prisma -> @prisma/config` | Allowlisted until `2027-03-31` in `audit-allowlist.json` (`npm run audit:deps` passes); never bundled into runtime. |
| **Mixed `mergedAt` clock** | `Patient.mergedAt` uses `date_trunc('milliseconds', CURRENT_TIMESTAMP)` | Eliminates sub-ms `TIMESTAMP(3)` overshoot; theoretical tx-start lag under lock contention and app-vs-DB `@updatedAt` skew remain documented. |

---

## 3. Safe Branch Push, Draft-PR CI & Decoupled Merge Runbook

**Critical Facts (Live-Verified):**
- `main` **auto-deploys to Vercel Production** (`himss-portal.vercel.app`), while Neon `production` (`br-snowy-mountain-avv99u0g`) is at **`16` migrations** (`protected: false`, `schedule: []`).
- **`.github/workflows/ci.yml`** runs **`3` PR jobs** (`verify` incl. `audit:deps`, `pg-verify`, `browser-verify`) on `pull_request: [main]` using disposable UTC `postgres:18` containers. The `release` job is gated strictly on `if: github.ref == 'refs/heads/main'` and does **not** run `scripts/apply-privilege-separation.ts`.
- Pushing `feat/himss-2-clinical-foundation` triggers **no** GitHub Actions CI, **but DOES trigger a Vercel Preview deployment** (check Preview `DATABASE_URL` points to a non-production Neon branch before exercising Preview write routes).

### A. Non-Production Push & Draft-PR CI Run
1. **Confirm local clean refs (read-only):**
   - `git status --short` → empty
   - `git merge-base --is-ancestor origin/main HEAD` → exit `0` (`0` behind)
   - `git rev-parse main` → `06c03ca...` · `git rev-parse v0.1.0-rc.1^{commit}` → `06c03ca...`
2. **Confirm GitHub Actions secrets for `pg-staging` (optional nightly):**
   - If enabling `pg-staging`, ensure `PG_STAGING_TEST_DATABASE_URL`, `PG_STAGING_APP_TEST_URL`, and `PG_STAGING_AUDIT_READER_URL` point strictly to isolated `himss2-dev` (never `production`).
3. **Push ONLY the feature branch (pure fast-forward from `8c8e719`, never `--force`, never `main`):**
   ```powershell
   git push origin feat/himss-2-clinical-foundation
   ```
4. **Open a Draft Pull Request** targeting `main` labeled `DO-NOT-MERGE: Batch E3 External Gates Pending`.
5. **Wait for ALL `3` PR CI jobs green:** `verify` (includes `audit:deps`), `pg-verify` (Pass 1 owner + Pass 2 `hims_app`), and `browser-verify` (English + `12/12` Hindi responsive).
6. **Archive CI Run URL + SHA** into Section 6 sign-off log below.

### B. Merging to `main` Without Affecting Production (Only After Decoupling BOTH Levers)
1. **Check GitHub `Settings → Environments → production → Secrets`:** Confirm `MIGRATION_DATABASE_URL` is **unset** (if set to Neon `production`, merging `main` triggers migrations `#17–#27`). Do **not** push an empty commit to `main` before checking this secret.
2. **Decouple Vercel Production Branch:** Create/push `release/production` at `06c03ca` (`git checkout -b release/production 06c03ca; git push -u origin release/production`), then set Vercel **Project → Settings → Git → Production Branch** to `release/production` and verify directly in Vercel settings (keeps live prod frozen at `06c03ca`; `release/**` runs CI without triggering `release`).
3. **Enable `main` branch protection** requiring PR + `verify`, `pg-verify`, `browser-verify`.
4. **Merge via "Create a merge commit" (`--no-ff`, preserving all 34 SHAs)** and tag `v0.2.0-rc.1` (leaving `v0.1.0-rc.1` untouched).

### C. Production Go-Live Sequence (Only After All 6 External Gates Pass)
1. Enable Neon `production` protection & automated snapshot schedule (`E-M18`) and take a fresh pre-migration snapshot.
2. Complete Gate 3 (27-migration DR/PITR restore drill on a temporary branch).
3. Run `npx prisma migrate deploy` with `MIGRATION_DATABASE_URL` (`11` migrations `#17–#27`).
4. Run **`npx tsx scripts/apply-privilege-separation.ts`** with `MIGRATION_DATABASE_URL` (**without** `--create-local-roles`) — CI's `release` job omits this step.
5. Run `npm run verify:privileges`, `npm run verify:pg-objects`, `npm run verify:invariants`, and `npm run audit:verify:exports`.
6. Only then fast-forward `release/production` (or repoint Vercel Production Branch back to `main`) and verify live health/smoke checks.

---

## 4. Six Mandatory External Release Gates (Pass/Fail Criteria)

### Gate 1 — Independent External VAPT & Security Remediation
- **Owner:** Certified external penetration-testing firm (CERT-In empanelled preferred for Indian hospitals) + Engineering Lead.
- **Scope:** All `103` HTTP handlers, `/kiosk`, `/book`, `/display`, `/queue/[code]`, auth/OTP/session/CSRF/origin boundaries, multi-tenant RLS bypass testing, `X-Expected-Facility-Id` tampering, `SECURITY DEFINER` RPC probes, file/JSON size limits, rate-limit evasion, and CSP/header audit on a staging deployment mirroring production proxy headers.
- **Pass Criteria:**
  - Formal signed VAPT report delivered (PDF + findings CSV + re-test certificate).
  - **`0` open Critical**, **`0` open High** findings.
  - All Medium findings either fixed & re-tested or formally risk-accepted in writing by Hospital CISO / Medical Director.
  - Verified client-IP extraction behind the real production proxy/CDN/WAF (`TRUST_PROXY_PLATFORM` or `TRUSTED_IP_HEADER` + Turnstile/WAF bot rules on public guest booking & OTP routes).
- **Evidence Artifact Path / Ref:** `_Pending external VAPT report_` · **Verdict:** `[ ] PASS  [x] FAIL (Pending)`

### Gate 2 — Live TRAI-DLT SMS & WhatsApp Business Delivery & Reconciliation
- **Owner:** Telecom/Vendor Ops + Product Lead.
- **Scope:** End-to-end tests using **real** TRAI-DLT Entity/Sender/Template IDs and Meta WhatsApp Business Cloud API credentials on synthetic/staff test handsets (zero patient PHI).
- **Pass Criteria:**
  - `OTP_PROVIDER=TRAI_DLT` verified live; `DevOnlyStubVerificationProvider` confirmed returning `503` when unset in `NODE_ENV=production`.
  - Booking confirmation SMS + Waitlist offer SMS/WhatsApp delivered end-to-end via durable `NotificationDelivery` outbox.
  - Provider webhook / status reconciliation tested for `DELIVERED`, `FAILED`, retry-after-crash recovery, and `DEAD_LETTER` exhaustion.
  - Inbound opt-out (`STOP` / carrier suppression) reconciled into `NotificationConsent` (`optedIn=false`); external scheduler verified calling `GET/POST /api/cron/waitlist-expire` with `Authorization: Bearer <CRON_SECRET>` and alerting on HTTP `207`/`503`.
  - At least 1 Indian telecom carrier delivery report per SMS template (`OTP`, `BOOKING_CONFIRMED`, `WAITLIST_OFFER`).
- **Evidence Artifact Path / Ref:** `_Pending carrier DLR logs_` · **Verdict:** `[ ] PASS  [x] FAIL (Pending)`

### Gate 3 — Current-Schema (27-Migration) Disaster-Recovery & PITR Restore Drill
- **Owner:** Database / SRE Lead.
- **Scope:** Restore a fresh Neon branch from a **current** snapshot/PITR timestamp carrying **all `27` migrations** (the historical drill in [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md) predates migrations `#17–#27`).
- **Pass Criteria:**
  - Restore completes within target hospital **RTO** (document exact wall-clock seconds/minutes) and **RPO** (measured timestamp gap).
  - Run `npx prisma migrate status` (zero pending), `npm run verify:pg-objects`, `npm run verify:privileges`, `npm run verify:invariants`, and `npm run audit:verify:exports` against the restored branch — **all pass**.
  - Stream an offline audit export via `scripts/export-audit-logs.ts` (`hims_audit_reader`, real external `Ed25519` key stored outside Neon) and verify via `npm run audit:verify -- --require-signature` with `DATABASE_URL=""`.
  - Delete temporary restored branch post-drill; record branch IDs, timestamps, and measured RTO/RPO.
- **Evidence Artifact Path / Ref:** `_Pending 27-migration DR drill log_` · **Verdict:** `[ ] PASS  [x] FAIL (Pending)`

### Gate 4 — Neon `production` Branch Protection & Automated Snapshot Schedule (`E-M18`)
- **Owner:** Cloud/Database Administrator.
- **Current Defect:** Live Neon read-only check (`raspy-fire-63347580` / `br-snowy-mountain-avv99u0g`) observed `protected: false` and `get_snapshot_schedule = []` (only `1` manual snapshot from `2026-12-18`).
- **Pass Criteria:**
  - Enable `protected: true` on Neon `production` branch (prevents accidental deletion/reset).
  - Configure automated daily (or hourly/daily tier-appropriate) snapshot retention schedule covering statutory recovery window.
  - Enable SSO/MFA + least-privilege IAM on both Neon and Vercel orgs; restrict DB IP allowlists / private networking if supported by hospital plan.
  - Verify `MIGRATION_DATABASE_URL` (`neondb_owner`) is **absent** from Vercel runtime env vars and stored only in protected GitHub `production` deployment environment with required human reviewer approval.
  - Confirm external WORM/SIEM archival with **`180`-day rolling retention** (CERT-In Directions 2022) and independent off-host `Ed25519` audit signing key rotation procedure.
- **Evidence Artifact Path / Ref:** `_Pending Neon protection screenshot/JSON & SIEM config_` · **Verdict:** `[ ] PASS  [x] FAIL (Pending)`

### Gate 5 — India Data Residency (`ap-south-1`) & DPDP Act 2023 Governance
- **Owner:** Legal Counsel / Data Protection Officer (DPO) + Infrastructure Lead.
- **Current Gap:** Showcase Neon (`us-east-1`) and Vercel (`iad1`) run in the **US**, NOT India.
- **Pass Criteria:**
  - Provision production PostgreSQL (`Neon` or managed PG 18) and application compute (`Vercel` `bom1` Mumbai / approved Indian cloud) in **India (`ap-south-1` / Mumbai or approved sovereign region)** with zero unintended cross-border PHI replicas/logs.
  - Signed Data Processing Agreements (DPAs) executed with cloud, SMS/WhatsApp, observability, and backup vendors.
  - Published Privacy Notice, appointed DPO/grievance officer contact, data-principal rights SOP (access/correction/erasure reconciled against statutory medical-record retention laws), and 6-hour CERT-In / DPDP breach-notification runbook.
  - Verified zero demo accounts (`@hims.demo`), zero synthetic seed data, and `NEXT_PUBLIC_ENABLE_DEMO_LOGIN` unset/false.
- **Evidence Artifact Path / Ref:** `_Pending residency attestation & signed DPAs_` · **Verdict:** `[ ] PASS  [x] FAIL (Pending)`

### Gate 6 — Practicing Clinician Sign-Off on All 7 Clinical Hazards (`CH-01`–`CH-07`)
- **Owner:** Licensed Practicing Physician(s), Charge Nurse, and Clinical Pharmacist (NOT the software author).
- **Scope:** Hands-on synthetic walkthrough of [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md) covering:
  - **`CH-01`:** Wrong-patient charting & `/consultations` identity banner + slow-network switch test.
  - **`CH-02`:** Allergy screening limitations (6-class dictionary, sulfates, NFKC variants, override rationale & `conflictDigest`).
  - **`CH-03`:** Immutable signed consultations + append-only amendments.
  - **`CH-04`:** Cross-facility isolation & `DOCTOR` care-relationship boundaries (`CANCELLED` exclusion, merged records).
  - **`CH-05`:** Non-destructive duplicate merge & `ADMIN`-only clinical-review unmerge.
  - **`CH-06`:** Vital-sign UCUM tenths storage (`0.1 Cel`, `0.1 cm`), adult-only unvalidated screening thresholds, and pediatric `<18y` amber banner.
  - **`CH-07`:** Policy verification — zero AI diagnosis / automated dosing endpoints; CDSCO review trigger before any future CDS.
- **Also Complete:** Manual assistive-tech check (`NVDA`, `VoiceOver`, `TalkBack`, 200% zoom, forced-colors) and hospital-SOP confirmation of `E-M14` (`ADMIN`/`RECEPTION` permissions).
- **Pass Criteria:** Signed table completed in [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md) with reviewer registration numbers, dates (IST), and synthetic scenario logs.
- **Evidence Artifact Path / Ref:** `_Pending clinician sign-off PDF_` · **Verdict:** `[ ] PASS  [x] FAIL (Pending)`

---

## 5. Production Deployment-Day Environment & PostgreSQL Checklist

### Mandatory PostgreSQL Runtime Configuration
- [ ] **PostgreSQL server `TimeZone = 'UTC'` and `log_timezone = 'UTC'`** — *Mandatory.* Non-UTC sessions (e.g., Windows `Asia/Calcutta`) broke `QueueTok_expiry_after_created` (`23514`) and `Patient.mergedAt` comparisons during local drills (`task-12581`). Verify live with `SHOW TimeZone;` → `UTC`.
- [ ] PostgreSQL **18.x** (matching CI `postgres:18` and `himss2-dev` PG 18.7) with `sslmode=verify-full` / `require` and direct endpoint reserved strictly for migrations/tests/purges (pooler endpoint only for stateless app runtime).
- [ ] Roles verified via `npm run verify:privileges`: `hims_app` (`NOBYPASSRLS`, zero DDL, zero `_prisma_migrations`/`AuditChainState`), `hims_audit_reader` (`SELECT` only on `AuditLog` + `AuditExport`), `neondb_owner` (migrations/DR/OTP-purge only).
- [ ] Scheduled jobs configured outside serverless isolates:
  - `/api/cron/waitlist-expire` (every 1–5 min, `Authorization: Bearer <CRON_SECRET>`, alert on non-`200`).
  - `scripts/purge-expired-otps.ts` (daily owner-role retention purge; dry-run first, `--apply` when approved).
  - `scripts/export-audit-logs.ts` (daily/hourly `hims_audit_reader` streaming export signed with off-host `Ed25519` key → WORM bucket + offline `npm run audit:verify -- --require-signature`).

### Mandatory Production Environment Variables (Cross-Referenced to `.env.example`)
| Variable | Required | Rule |
|---|---|---|
| `DATABASE_URL` | Yes | `hims_app` least-privilege pooler string (NEVER `neondb_owner`) |
| `MIGRATION_DATABASE_URL` | CI/Ops Only | **Never** present in Vercel runtime; protected GitHub `production` env only |
| `AUDIT_EXPORT_DATABASE_URL` | Exporter Only | `hims_audit_reader` read-only string |
| `AUTH_SECRET` | Yes | Independent CSPRNG `>= 32` bytes |
| `PHONE_HASH_SECRET` | Yes | Independent CSPRNG `>= 32` bytes (domain-separated HMAC; changing breaks lookup of existing hashes) |
| `OTP_HASH_SECRET` | Yes | Independent CSPRNG `>= 32` bytes |
| `APP_ORIGIN` | Yes | Exact comma-separated allowlist (`https://portal.hospital.in`) |
| `COOKIE_SECURE` | Yes | `true` (default in `NODE_ENV=production`) |
| `REQUIRE_ORIGIN_HEADER` | Recommended | `true` for strict browser CSRF enforcement |
| `TRUST_PROXY_PLATFORM` / `TRUSTED_IP_HEADER` | Yes (one) | Required so `extractClientIp` never fails closed with `503 PROXY_IP_NOT_CONFIGURED` |
| `CRON_SECRET` | Yes | Independent CSPRNG `>= 32` bytes matching external scheduler |
| `OTP_PROVIDER` + `SMS_DLT_*` | Yes | Real TRAI-DLT credentials (`ALLOW_DEV_OTP_HINT` unset/`false`) |
| `WHATSAPP_*` | Optional | All-or-nothing (partial config intentionally throws at startup/send in prod) |
| `AUDIT_SIGNING_PRIVATE_KEY_PEM` / `AUDIT_SIGNING_PUBLIC_KEY_PEM` | Exporter | External Ed25519 keypair stored strictly outside PostgreSQL |
| `NEXT_PUBLIC_ENABLE_DEMO_LOGIN` | **No / `false`** | Must remain unset or `"false"` in production (blocks `@hims.demo` & quick-fill) |
| `DEFAULT_TAX_RATE_BPS` | Optional | Hospital GST policy in basis points (default `500` = 5%) |
| `HIMSS_PG_POOL_MAX` / `HIMSS_PG_CONNECTION_TIMEOUT_MS` | Optional | Tune per Neon/PgBouncer compute tier (default `10` / `5000`) |
| `QUEUE_CALLED_HOLD_MINUTES` | Optional | Minutes before an unattended `CALLED` queue token is auto-held (`#15`, UTC-safe; default `10`, clamped `2..120`) |

---

## 6. Final Release Authorization Sign-Off Table

> Do **not** switch `Overall Verdict` from `FAIL` to `PASS` or deploy to production until every row below is signed with linked evidence.

| Role | Name & Organization | Gate(s) Approved | Date (IST) | Signature / Ticket Ref | Status |
|---|---|---|---|---|---|
| Engineering Lead | _Pending_ | Draft PR CI Run Green + Env Checklist | _Pending_ | _Pending_ | `PENDING` |
| External VAPT Lead | _Pending_ | Gate 1 (VAPT + Retest) | _Pending_ | _Pending_ | `PENDING` |
| Telecom / Vendor Ops | _Pending_ | Gate 2 (TRAI-DLT + WhatsApp + Cron) | _Pending_ | _Pending_ | `PENDING` |
| SRE / Database Lead | _Pending_ | Gate 3 (27-mig DR) + Gate 4 (Neon `E-M18` + SIEM) | _Pending_ | _Pending_ | `PENDING` |
| Legal / DPO | _Pending_ | Gate 5 (India Residency + DPDP Act 2023) | _Pending_ | _Pending_ | `PENDING` |
| Medical Director / Clinician(s) | _Pending_ | Gate 6 (`CH-01`–`CH-07` + `E-M14` SOP + AT review) | _Pending_ | _Pending_ | `PENDING` |
