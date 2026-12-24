# Six-Gate External Release-Readiness Tracker (Batch E3 + Track 3 PR `#4`)

**Updated:** `2026-12-24 (IST)`  
**Engineering Baseline (`main`):** **`e8c8b37`** (annotated tag **`v0.3.0-engineering-baseline`**, Option B merge of PRs `#5` `02ffe57`, `#7` `9824390`, `#8` `e8c8b37`; PRs `#4` `98ec0f0` and `#6` `43a0e4e` superseded with branches preserved; `verify`, `pg-verify`, `browser-verify`: **`3/3` GREEN** in run [`51518336579`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51518336579))  
**Protected Immutable Refs:** `main` = `e8c8b37` (`protected=True`) · `release/production` = `06c03ca` (`protected=True`, ruleset `30397058`, Vercel Production Branch) · Neon `production` (`br-snowy-mountain-avv99u0g`) = **`16` migrations** (`prod_no_mh_note=true`) · Neon `himss2-dev` (`br-lucky-queen-avvzdh6e`) = **`36` migrations** (`55` forced-RLS tables)  
**Phases 18–23 (`ADR-032` / HIC) & Track 1 (`ADR-033`):** Engineering baseline merged to `main` @ `e8c8b37` (`102` route files / `142` handlers / `31` pages / `55` forced-RLS tables / `36` migrations); **`CH-01`–`CH-17` remain `UNVALIDATED`** and **NOT deployed to production**  
**Cost Policy:** Strict **₹0 free-tier-only** until a real hospital buyer signs/purchases a deployment  
**Overall Production Release Verdict:** **`FAIL` / `HARD RELEASE HOLD`** *(real-patient PHI strictly prohibited)*

> **Core Governance Principle:** Passing CI (`3/3` green) and independent code review (`0 P0 / 0 P1 / 0 P2` open on Track 3.6) prove *software enforcement on synthetic data* — **never** external security assurance, carrier delivery, disaster recovery, statutory compliance, or clinical safety.

---

## 1. Master Release-Gate Matrix

| Gate | Folder | Named Owner | Independent Reviewer | Current Status | Key Blocker / ₹0 Reality |
|---|---|---|---|---|---|
| **Phase A** *(Containment & Secret Hygiene)* | [00-containment/](00-containment/) | `HarshkumarG007` | Owner-verified | **`PASS`** *(incl. `MFA_HMAC_KEY`/`MFA_ENCRYPTION_KEY` in `Preview`, `himss2-dev` `27→32`, Preview `14/14 PASS`, bypass secret removed + redeploy `dpl_BhUBkPnqGJkSuNpi8W3pMQwShC8H`, `2026-12-24 IST`)* | `Production` untouched (`AUTH_SECRET`, `DATABASE_URL` only; `16` migrations, `0` bytes written); `0` active bypass secrets & `0` shareable links |
| **Gate 1 — Independent VAPT** | [01-vapt/](01-vapt/vapt-scope-sheet.md) | Certified External VAPT Firm *(CERT-In empanelled preferred)* + Eng Lead | External VAPT Lead | **`PENDING`** *(scope sheet synced to `e8c8b37`)* | Paid vendor engagement deferred until hospital sale; scope covers **`102`** route files / **`142`** handlers / **`31`** pages / **`55`** RLS tables / **`36`** migrations |
| **Gate 2 — Notification Delivery** | [02-messaging/](02-messaging/README.md) | Telecom/Vendor Ops + Product Lead | `_Pending_` | **`PENDING`** *(drafts ready)* | Buyer Principal Entity (TRAI-DLT), Meta WA Business account, Resend/SES email adapter & external cron scheduler pending sale (`E-H10` fail-closed fix done in PR `#4`) |
| **Gate 3 — Disaster Recovery** | [03-dr-pitr/](03-dr-pitr/dr-drill-report.md) | Database / SRE Lead | `_Pending_` | **`PARTIAL` (`PENDING` closure)** | Option A PITR `16→27` drill **`PASS`** (RTO `~17s` ready / `4m 00s` verified, RPO `0s`); **snapshot-based restore `UNVALIDATED`** (Free tier `1/1` cap `HTTP 422`); must re-drill **`16→32`** migrations with `MFA_HMAC_KEY` before launch |
| **Gate 4 — Neon Production Protection & SIEM** | [04-neon-siem/](04-neon-siem/gate4-baseline-audit.md) | Cloud / Database Admin | `_Pending_` | **`PENDING`** *(blueprint ready)* | Live `free_v3` rejected `protected: true` (`HTTP 422`), `schedule: []`, `6h` PITR, `Hobby` Vercel, zero `180`-day CERT-In WORM/SIEM or KMS Ed25519 custody — plan upgrades pending sale |
| **Gate 5 — India Compliance & DPDP** | [05-residency-dpdp/](05-residency-dpdp/dlt-whatsapp-dpdp-templates.md) | Legal Counsel / DPO + Infra Lead | External Legal / DPO | **`PENDING`** *(templates drafted)* | Live `Neon/list_regions` confirms **zero India regions** (must deploy standard PG 18 to India `ap-south-1` / `asia-south1` / `Central India` at sale); Vercel `iad1` → `bom1` / India VPC; DPAs, DPO & CERT-In 6h SOP require counsel sign-off |
| **Gate 6 — Clinical Validation (`CH-01`–`CH-07`)** | [06-clinical/](06-clinical/clinician-walkthrough-kit.md) | Licensed Practicing Physician(s), Nurse, Pharmacist | Non-author clinicians | **`READY FOR WALKTHROUGH` / `UNVALIDATED` (`7/7`)** | **Runnable today for ₹0** on `dpl_BhUBkPnqGJkSuNpi8W3pMQwShC8H` (`himss2-dev` @ `32` migrations): `4` non-`.demo` accounts, `org_g6_west`/`fac_g6_west`, `7` synthetic patients & fixtures provisioned — awaiting practicing clinicians & `E-M14` SOP sign-off |

---

## 2. Gate-by-Gate Acceptance Criteria & Track 3.6 Scope Delta

### Gate 1 — Independent VAPT
- **Acceptance Criteria:** Signed PDF report + findings CSV + retest certificate; **`0` open Critical**, **`0` open High**; all Medium fixed/retested or risk-accepted in writing; live proxy IP extraction (`TRUST_PROXY_PLATFORM`/`TRUSTED_IP_HEADER`) and WAF/Turnstile verified on staging.
- **Current Engineering Baseline Scope Synced (`2026-12-24 IST`):** [vapt-scope-sheet.md](01-vapt/vapt-scope-sheet.md) updated to **`v0.3.0-engineering-baseline` (`e8c8b37`)** — **`102`** route files, **`142`** HTTP handlers (`+32` HIC/FHIR/practitioner handlers over Track 3 `98ec0f0`), **`31`** UI pages, **`55`** forced-RLS tables, **`36`** migrations.
- **Outstanding Risks:** Zero external adversarial pentest has run against the live deployed stack; internal/AI reviews do **not** satisfy Gate 1.

### Gate 2 — Notification Delivery (TRAI-DLT, WhatsApp, Email, Cron)
- **Acceptance Criteria:** See [02-messaging/README.md](02-messaging/README.md) — real DLRs for every SMS template, WA delivery (if enabled), crash recovery & `DEAD_LETTER`, opt-out → `NotificationConsent`, `/api/cron/waitlist-expire` `207`/`503` alerting, and live password-reset email dispatch.
- **Outstanding Risks:** Real carrier throttling, template rejections, DLT scrubbing, and webhook signature verification are untested.

### Gate 3 — Disaster Recovery (Snapshot + Full `32`-Migration Drill)
- **Acceptance Criteria:** Fresh **snapshot-based** restore drill (NOT only PITR) + full forward migration (`16 → 32` including `#28–#32`), `apply-privilege-separation.ts` (no `--create-local-roles`), all 5 DB verify scripts, offline Ed25519 streaming export verification (`--require-signature`, `DATABASE_URL=""`), measured RTO/RPO, temp-branch deletion proof, and independent reviewer sign-off.
- **Verified Prior Evidence:** Option A PITR `16→27` drill passed (`2026-12-23`, [dr-drill-report.md](03-dr-pitr/dr-drill-report.md)).
- **Outstanding Risks:** Snapshot restore remains `UNVALIDATED` (`snap-fancy-fire-avkssov1` is `2026-12-18`, Free tier `1/1` cap); migration `#28–#32` (`MFA` + `PasswordResetToken`) has not yet been DR-drilled against a restored `production` clone.

### Gate 4 — Neon Production Protection, Access Controls, Migrations & SIEM
- **Acceptance Criteria:** `protected: true`, automated snapshot schedule, PITR `>= 7–30` days, IP allowlist/private networking, `MIGRATION_DATABASE_URL` absent from Vercel runtime, `MFA_HMAC_KEY` + `MFA_ENCRYPTION_KEY` + `AUTH_SECRET` rotated & separated, `180`-day CERT-In WORM/SIEM archival, KMS/HSM `Ed25519` key custody, runtime alerting (`5xx`, cron, `LOGIN_FAILED`, clock skew), attested IAM/MFA on cloud orgs, and `release` workflow running `apply-privilege-separation.ts` + `verify:privileges` + `verify:invariants`.
- **Note on `ci.yml` `release` job:** Fixed in PR `#8` (`e8c8b37`) — `release` now runs `apply-privilege-separation.ts` (without `--create-local-roles`), `verify:pg-objects`, `verify:privileges`, and `verify:invariants`, with `concurrency: group: production-release`. `MIGRATION_DATABASE_URL` remains **absent** in GitHub `production` environment secrets (confirmed `2026-12-24`).

### Gate 5 — India Compliance & DPDP Act 2023
- **Acceptance Criteria:** India-region PostgreSQL 18 + India app compute (zero unintended US PHI replicas/logs), signed DPAs (cloud, SMS/WA, email, SIEM), published Privacy Notice, named DPO/grievance officer, DPDP Rules 2025 readiness (core obligations May 13, 2027, `G.S.R. 846(E)`), data-principal rights SOP reconciled with medical-record retention laws, 6-hour CERT-In breach runbook, and verified zero `@hims.demo` accounts / `NEXT_PUBLIC_ENABLE_DEMO_LOGIN` unset.
- **Outstanding Risks:** Current Neon (`us-east-1`) and Vercel (`iad1`) hosting is **US-only**; Neon has zero India regions.

### Gate 6 — Practicing Clinician Validation (`CH-01`–`CH-07`)
- **Authoritative Register:** [CLINICAL_HAZARD_REGISTER.md](../../clinical/CLINICAL_HAZARD_REGISTER.md) · Walkthrough Script: [clinician-walkthrough-kit.md](06-clinical/clinician-walkthrough-kit.md)
- **Acceptance Criteria:** Signed walkthrough table by licensed non-author clinicians (Doctor, Nurse, Pharmacist, Medical Records Officer, Medical Director) covering `CH-01`–`CH-07`, `E-M14` role-scope SOP approval, EN/HI patient-access copy review, and manual assistive-tech check (`NVDA`, `VoiceOver`, `TalkBack`, 200% zoom, forced-colors). Preserve screenshots, test results, IST timestamps, registration numbers, and reviewer sign-offs in the controlled vault.
- **Prepared Synthetic Environment (`2026-12-24 IST`, `himss2-dev` `br-lucky-queen-avvzdh6e` ONLY, ZERO real PHI, ZERO `.demo` accounts):**
  - **Preview URL:** `https://himss-portal-83podturz-harsh-kumar-g.vercel.app/login` (`dpl_BhUBkPnqGJkSuNpi8W3pMQwShC8H`, Vercel Authentication enabled, `0` bypass secrets, `0` shareable links). *Note: clinicians need authorized Vercel access or facilitated live screen-share; passwords are stored out-of-band only (never in chat/git).*
  - **Non-`.demo` Accounts (`@walkthrough.himss.invalid`, RFC 2606):**
    - `admin.g6@walkthrough.himss.invalid` (`ADMIN`, `MAIN` + `G6-WEST`, `mfaGraceStartedAt` initialized) — `CH-04` multi-org/facility switch + `409 FACILITY_CONTEXT_CHANGED`, `CH-05` merge/unmerge, `E-M14` admin/audit scope
    - `doctor.g6@walkthrough.himss.invalid` (`DOCTOR`, `MAIN` only, `doc_g6_main` — Dr. Kavita Rao) — `CH-01`–`CH-07` clinical workflow
    - `reception.g6@walkthrough.himss.invalid` (`RECEPTION`, `MAIN` only) — registration, vitals (`CH-06`), billing, discharge, `E-M14` scope
    - `doctor.west.g6@walkthrough.himss.invalid` (`DOCTOR`, `G6-WEST` / `org_g6_west` only, `doc_g6_west` — Dr. Vikram Desai) — `CH-04` cross-org/cross-facility isolation
  - **Synthetic Fixtures (`org_g6_west` / `fac_g6_west` `G6-WEST`, `dep_g6_west`, `4` slots on `2026-12-24` IST, `4` appointments):**
    - `G6-SYNTH-2026-001` (`pat_g6_a_allergy`, age `38`, active `Penicillin` `SEVERE`, `CHECKED_IN`) → `CH-01`, `CH-02`, `CH-06`
    - `G6-SYNTH-2026-002` (`pat_g6_b_clean`, age `34`, no allergies, `CHECKED_IN`) → `CH-01` rapid switch, `CH-03` sign + amendment
    - `G6-SYNTH-2026-003` (`pat_g6_c_unassigned`, age `41`, **`CANCELLED`-only** appt) → `CH-04` care-relationship denial
    - `G6-SYNTH-2026-004` (`pat_g6_d_merge_src`, age `47`, active `Sulfa` `MODERATE`) & `G6-SYNTH-2026-005` (`pat_g6_e_merge_tgt`, age `47`) → `CH-05` merge/unmerge + `CH-02` merged allergy screening
    - `G6-SYNTH-2026-006` (`pat_g6_f_pediatric`, age `8`) → `CH-06` `<18y` adult-only amber `role="alert"` banner
    - `G6-SYNTH-2026-007` (`pat_g6_west_iso`, age `36`, `org_g6_west` / `G6-WEST`, `BOOKED`) → `CH-04` cross-org/cross-facility leakage denial
- **Hazard Readiness Table (`7/7` Remain `UNVALIDATED` — Technical Tests Cannot Close Clinical Hazards):**

| Hazard ID | Authoritative Hazard (`CLINICAL_HAZARD_REGISTER.md`) | Prepared Synthetic Fixture | Required Practicing-Clinician Evidence | Status |
|---|---|---|---|---|
| `CH-01` | Wrong-patient documentation or prescribing | `001` + `002` (`CHECKED_IN`, `doc_g6_main`) | Rapid switch under Slow 3G, identity banner, cleared stale notes, Save lock, server ownership | **`UNVALIDATED`** |
| `CH-02` | Medication prescribed against documented active allergy | `001` (`Penicillin`) + merged `004` (`Sulfa`) | Cross-class `Amoxicillin` block, Unicode/hyphen fold, rationale + stale-ack `409`, `E-M10` 6-class DB acceptance | **`UNVALIDATED`** |
| `CH-03` | Silent alteration or deletion of signed clinical record | `002` (sign live, then amend) | `CONSULTATION_LOCKED`, `<5`-char reject, immutable original + authored `ConsultationAmendment` | **`UNVALIDATED`** |
| `CH-04` | Cross-hospital / cross-facility patient record leakage | `003` (`CANCELLED`-only), `007` (`G6-WEST`), `admin.g6` | Denied `003`/`007` access for `doctor.g6`, cross-tab `409 FACILITY_CONTEXT_CHANGED` | **`UNVALIDATED`** |
| `CH-05` | Fragmented clinical history from duplicate patient records | `004` (`Sulfa`) + `005` (`Target`) | Merge blocks source (`409 PATIENT_MERGED`), target 360° shows `Sulfa`, unmerge triggers `409 UNMERGE_REQUIRES_CLINICAL_REVIEW` | **`UNVALIDATED`** |
| `CH-06` | Implausible or unit-ambiguous vital signs | `001` (adult) + `006` (pediatric, age `8`) | Tenth-unit clarity (`0.1 Cel`, `0.1 cm`), out-of-range block, critical alerts, `<18y` amber banner (`E-M11`) | **`UNVALIDATED`** |
| `CH-07` | Unvalidated automated clinical recommendations / dosing | All routes (`/consultations`, `/patients`, `/queue`, `/kiosk`, `/book`) | Confirmed zero AI diagnosis, automated treatment suggestions, or dosing calculators (`ADR-029`/`031`) | **`UNVALIDATED`** |

- **Outstanding Risks:** `7/7` hazards remain **`UNVALIDATED`**; deterministic allergy dictionary (`E-M10`, ~49 terms / 6 classes) and adult-only vital thresholds (`E-M11`) require explicit clinical acceptance and disclaimers.

---

## 3. Secure Preview Setup Runbook: Dedicated `MFA_HMAC_KEY` (Do NOT Paste Secrets Into Chat)

Before exercising Track 3.6 MFA/password-reset flows on the **Vercel Preview** deployment (`himss2-dev` **only** — never `production`!):

1. **Preview secrets configured (`2026-12-24 IST`):** Independent 64-hex CSPRNG **`MFA_HMAC_KEY`** and **`MFA_ENCRYPTION_KEY`** were generated locally and added blindly via stdin (`vercel env add ... preview --type secret`) to `harsh-kumar-g/himss-portal` **`Preview` ONLY** (`Hidden` / `Secret`). Zero secret bytes entered chat, logs, or git; `Production` env was verified untouched (`AUTH_SECRET` and `DATABASE_URL` only).
2. **If rotating later:** Generate a fresh 64-hex key locally into a short-lived temp file outside the repo, pass via `vercel env update <NAME> preview --type secret < file`, delete the temp file, and rotate `MFA_HMAC_KEY_PREVIOUS` / `MFA_ENCRYPTION_KEYS` per `.env.example`.
3. **Isolated `himss2-dev` Upgrade & Preview Verification (`COMPLETED`, `2026-12-24 IST`):**
   - **Pre-migration backup:** Created zero-compute free-tier branch `himss2-dev-pre-t36-20261224` (`br-silent-math-avkof2z1`, parent `br-lucky-queen-avvzdh6e`, `parent_lsn: 0/45093B8`, `compute_time_seconds: 0`). Existing snapshot `snap-fancy-fire-avkssov1` preserved untouched.
   - **Migrations `#28–#32` + `privilege-separation.sql`:** Applied strictly to `himss2-dev` (`br-lucky-queen-avvzdh6e`) with exact LF SHA-256 `_prisma_migrations` checksums (`#28` `4ed606ed...`, `#29` `c1741fed...`, `#30` `f44b07d8...`, `#31` `1b83ebed...`, `#32` `a8af8ce7...`).
   - **Live SQL Catalog & Invariant Parity (zero credential exposure):** `32` applied / `0` unfinished / `0` rolled back; `41` forced-RLS tables (`4` `deny_all` zero-grant auth/MFA tables); `102` CHECK constraints (`MfaFactor_secret_v1` allows `v[12]:`); `13` enabled triggers; `29` `SECURITY DEFINER` RPCs (`hims_app` EXECUTE only, `0` `PUBLIC`/`hims_audit_reader`, all pinned `search_path=public, pg_temp`) + `2` trigger fns (`0` exec); `hims_app` & `hims_audit_reader` `NOBYPASSRLS`/`NOSUPERUSER`; `admin@hims.demo` `mfaGraceStartedAt` backfilled; `load_session_user_context` returns `mfa_enabled` & `mfa_grace_started_at`; post-test `AuditLog` `229` rows, `seq` `1..1881` (`highWaterSeq=lastSeq=1881`, `head_hash_matches=true`, `broken_links=0`). *(CLI scripts `verify:pg-objects`/`verify:privileges`/`verify:invariants` passed in CI run `51406926638`; SQL parity ran live on `himss2-dev` without printing any DB URI.)*
   - **Vercel Preview Redeploys:** `dpl_9JbAPGjmSZ1FYiqmpunK8ZXkpT1i` (initial post-key deploy, `14/14` smoke test) → **housekeeping cleanup completed (`2026-12-24 IST`)**: removed temporary **Protection Bypass for Automation** secret (`0` active entries, `0` shareable links, `Vercel Authentication` kept enabled) and redeployed cleanly as **`dpl_BhUBkPnqGJkSuNpi8W3pMQwShC8H`** (`https://himss-portal-83podturz-harsh-kumar-g.vercel.app`, `target: preview`, `READY`, dropping the removed bypass env var from runtime).
   - **Post-Cleanup Verification:** Raw unauthenticated `/api/health` → `302` (Vercel Authentication enforced). Authenticated Vercel browser session: `/api/health` → `200` (`{"status":"ok","db":"connected"}`), `/login` → `200` (all `16` requests `200`, clean form, zero demo quick-fill buttons; note `7` Preview-only CSP console notices from Vercel Live toolbar injection — `6×` inline style + `1×` `vercel.live` iframe blocked by strict `default-src 'self'`; zero JS runtime/hydration errors).
   - **Runtime Checks (`dpl_9JbAPGjmSZ1FYiqmpunK8ZXkpT1i`, pre-cleanup smoke):** `/api/health` `200`, `/api/public/slots?facilityCode=MAIN` `200`, `/login`/`/forgot-password`/`/reset-password?token=...` `200`, `/settings/security` unauth `307`, `/api/auth/mfa/status` unauth `401`, `/api/auth/password-reset/request` uniform fail-closed `503 PASSWORD_RESET_DELIVERY_NOT_CONFIGURED` (both unknown & `admin@hims.demo`), `/api/auth/password-reset/confirm` invalid token `401`, `.demo` login rejected (`LOGIN_FAILED_DISABLED` / `DEMO_LOGIN_DISABLED`).
   - **14/14 Authenticated Smoke Test (isolated RFC 2606 account `usr_preview_t36_smoke_rfc`, deactivated `active=false` post-test):** `__Host-hims_session` (`HttpOnly; Secure; SameSite=Lax`), `X-Expected-Facility-Id` mismatch `409 FACILITY_CONTEXT_CHANGED`, MFA enroll (`qr.viewBoxSize=45`, `UserMfaFactor` stored as **`v2:`** envelope), verify-enrollment (`10` recovery codes + cookie rotation), pre-MFA cookie invalidated (`401`), post-MFA `unusedRecoveryCount=10`, MFA login returns `mfaRequired=true` with **no** session cookie, replayed TOTP step `401`, recovery code completes login (`unusedRecoveryCount=9`), cross-origin CSRF disable `403`, MFA disable `200` + post-disable cookie invalidated (`401`). DB verified `v2_disabled_factor=1`, `active_recovery_codes=0`, `open_challenges=0`.
   - **Production Re-Verification:** Neon `production` (`br-snowy-mountain-avv99u0g`) verified **`16` migrations**, `written_data_bytes: 0`. Vercel `Production` env untouched (`AUTH_SECRET`, `DATABASE_URL` only).
   - **Gate 6 Provisioning Completed:** See Section 2 (`4` dedicated non-`.demo` `@walkthrough.himss.invalid` accounts + `org_g6_west`/`fac_g6_west` + `7` synthetic patients + `2` active allergies + `4` slots + `4` appointments strictly on `himss2-dev`). Passwords held locally outside the repo only.
4. **Nightly `pg-staging` GitHub Secret (Optional):**
   - If enabling nightly `pg-staging`, add `PG_STAGING_MFA_ENCRYPTION_KEY` and `PG_STAGING_MFA_HMAC_KEY` (pointing strictly to isolated `himss2-dev` synthetic test data).
5. **Hygiene:** Never paste, commit, or screenshot `MFA_HMAC_KEY`, `MFA_ENCRYPTION_KEY`, or any DB connection URI.

---

## 4. Non-Blocking Track 3 Backlog (Carry Alongside External Gates)

- Residual `P3` items from Track 3.6 audit (`docs/audit/18_TRACK3_AUTH_MFA_INDEPENDENT_REVIEW.md` on Draft PR `#4` @ `98ec0f0`): `F-07` (`emailKey` multi-IP accounting), separate-tx audit inserts (`F-09` residual), `F-10.3/.4/.5/.6/.9`, and additional HTTP/edge-case test evidence.
- Non-blocking CI deprecation notices (`actions/checkout@v4`, `setup-node@v4`, `setup-python@v5` forced onto Node.js 24).
- `verify_browser_e2e.py` Step 3C test stability improvement (wait for appointment detail fetch / enabled Save button before filling fields).
