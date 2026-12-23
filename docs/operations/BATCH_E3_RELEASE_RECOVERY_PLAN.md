# Batch E3 — Consolidated Production Release Recovery Plan

**Repository:** `https://github.com/HarshkumarG007/HIMSS`  
**Candidate Branch / Pushed HEAD:** `feat/himss-2-clinical-foundation` @ `f3acebc` (`35` commits ahead of `main`, `0` behind; Vercel Preview `dpl_sumx1XmMwPudxJ8Bzgvggo5vBnAU` `READY`, `target: null`)  
**Immutable Baseline:** `main` = `06c03ca` · tag `v0.1.0-rc.1` = `083dea5` (peels to `06c03ca`)  
**Production DB Snapshot (Live Read-Only):** Neon `production` (`br-snowy-mountain-avv99u0g`, `us-east-1`) — **`16` applied migrations**, **`protected: false`**, **`schedule: []`** *(delta = `11` migrations `#17–#27`)*  
**Current Overall Release Verdict:** **`FAIL` (HARD RELEASE HOLD)** · **Clinical Hazards:** **`7 / 7 UNVALIDATED`**

> **Purpose:** Consolidates every open blocker, unverified assumption, residual technical caveat, and external gate from:
> 1. [BATCH_E3_RELEASE_GATE_PACKET.md](BATCH_E3_RELEASE_GATE_PACKET.md)
> 2. [16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md](../audit/16_PHASE_17_3E_INDEPENDENT_RELEASE_VERIFICATION.md)
> 3. [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md)
>
> **Core Rule:** Passing local tests (`43/43` Vitest / `207/207`, `23/23` PG / `110/110`, English + `12/12` Hindi Playwright, `AUDIT DEPS OK`) proves *software enforcement on synthetic data* — **never** clinical adequacy, security certification, carrier delivery, or DPDP compliance. Do **not** edit application code just to turn `FAIL` into `GREEN`; close real blockers with objective, independently reviewed evidence.

---

## 1. End-to-End Release Hold & Authorization Flow

```mermaid
flowchart TD
  A["Phase A: Hard Hold & Containment (Freeze PR / main / prod / PHI)"] --> B["Decouple GitHub MIGRATION_DATABASE_URL & Vercel Production Branch"]
  B --> C["Open Draft PR & Pass GitHub Actions CI (verify, pg-verify, browser-verify)"]
  C --> D["Phase B: Execute All 6 External Release Gates"]
  D --> E{"Gates 1-5 Independently PASS?"}
  E -->|No| F["Keep Release BLOCKED / Remediate Findings"]
  F --> D
  E -->|Yes| G{"Gate 6: CH-01..CH-07 Clinician Sign-Off?"}
  G -->|No| F
  G -->|Yes| H["Phase C: Written GO / NO-GO Release Authorization"]
  H --> I["Snapshot + DR-Verified 11-Mig Deploy (#17-#27) + apply-privilege-separation.ts"]
  I --> J["Post-Deploy Checks (privileges, pg-objects, invariants, exports, smoke)"]
  J --> K["Controlled Pilot Onboarding (Synthetic Smoke -> Approved Real Cohort)"]
```

---

## 2. Phase A — Immediate Containment & Auto-Lever Decoupling

| ID | Source | Current State | Exact Action Needed | Owner | Reviewer / Approver | Evidence Required (`evidence/`) | Acceptance Criteria |
|---|---|---|---|---|---|---|---|
| **A-01** | Gate Packet §3 | **Open (Policy)** | Freeze merges to `main`, production deploys, prod migrations (`#17–#27`), and real PHI onboarding. Use synthetic data only. | Project Owner / Release Manager | Engineering Lead | `00-containment/freeze-notice.md` (date + policy ack) | Zero unauthorized prod mutations; `main` remains `06c03ca` until Phase A-03 & A-04 pass. |
| **A-02** | Gate Packet §3B; `ci.yml:278` | **Unverified (Human Check)** | Open GitHub `Settings → Environments → production → Secrets` and verify `MIGRATION_DATABASE_URL` is **absent** (or locked behind required reviewers on a non-prod scratch DB). Do **not** push an empty commit to `main` first. | DevOps / Platform Engineer | Release Manager | `00-containment/github-prod-env.png` (redacted secret *names* only, zero values) | Screenshot/log confirms `MIGRATION_DATABASE_URL` absent from `production` env (or approved scratch-only target). |
| **A-03** | Live Vercel check (`prj_yOsMlAObua1gq1rZUIQXHo8qU3sP`) | **Open (Active Auto-Deploy)** | Create & push `release/production` at `06c03ca` (`git checkout -b release/production 06c03ca; git push -u origin release/production`). Repoint Vercel `Project → Settings → Git → Production Branch` to `release/production`. Also verify Preview `DATABASE_URL` points to non-production Neon branch (`himss2-dev` or `audit-staging`). | DevOps / Platform Engineer | Engineering Lead | `00-containment/vercel-git-settings.png` + `vercel-preview-db-target.md` | Production Branch = `release/production` (`06c03ca`); live `himss-portal.vercel.app` unchanged; Preview DB target confirmed non-production (or write routes untouched). |
| **A-04** | `16_PHASE...md` §4.8; Gate Packet §3A | **Pushed (`f3acebc`), Draft PR Not Yet Opened** | Open Draft PR (`main...feat/himss-2-clinical-foundation`, label `DO-NOT-MERGE: Batch E3 External Gates Pending`). Wait for all `3` PR CI jobs green (`verify` incl. `audit:deps`, `pg-verify`, `browser-verify`). Enable branch protection on `main` requiring PR + those `3` checks. | Engineering Lead | Release Manager | `00-containment/ci-draft-pr-run.md` (PR URL, CI run URL, SHA `f3acebc`, job pass screenshots) | All `3` GitHub Actions jobs `success` on UTC `postgres:18`; `main` branch protection enabled; PR stays Draft until Phase C. |
| **A-05** | `16_PHASE...md` §4.1; Gate Packet §5 | **Unverified Outside Repo** | Record non-secret inventory of required runtime env-var *names* & presence for staging/production (`DATABASE_URL` as `hims_app`, `AUTH_SECRET`, `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`, `APP_ORIGIN`, `COOKIE_SECURE=true`, `TRUST_PROXY_PLATFORM`/`TRUSTED_IP_HEADER`, `CRON_SECRET`, `OTP_PROVIDER`, `SMS_DLT_*`, `NEXT_PUBLIC_ENABLE_DEMO_LOGIN` unset/`false`). | DevOps / Platform Engineer | Security Reviewer | `00-containment/env-inventory-checklist.md` (boolean present/absent + length check, **zero secret values**) | Every mandatory production key verified configured; `MIGRATION_DATABASE_URL` absent from Vercel runtime; `NEXT_PUBLIC_ENABLE_DEMO_LOGIN` unset/`false`. |

---

## 3. Phase B — Six Mandatory External Release Gates (All Currently `BLOCKED`)

| Gate | Source & Req IDs | Current State | Exact Action Needed | Owner | Independent Reviewer / Approver | Evidence Artifact (`evidence/`) | Objective Pass Criteria |
|---|---|---|---|---|---|---|---|
| **Gate 1 — Independent VAPT** | Gate Packet §4.1; `16_PHASE...md` §4.6, §4.8, §4.10 | **Not Started (`BLOCKED`)** | Commission independent security firm (CERT-In empanelled preferred) against isolated staging mirroring production proxy headers. Cover all `103` HTTP handlers, public routes (`/kiosk`, `/book`, `/display`, `/queue/[code]`), auth/OTP/session/CSRF/Origin, real RLS/IDOR object ownership, `X-Expected-Facility-Id`, `SECURITY DEFINER` RPCs, rate-limit evasion / Turnstile / WAF, CSP/headers, and client-bundle secret scan. Remediate & retest. | Independent Security Firm (coordinated by Engineering Lead) | Hospital CISO / External VAPT Lead | `01-vapt/vapt-report.pdf`, `01-vapt/findings-tracker.csv`, `01-vapt/retest-certificate.pdf`, `01-vapt/waf-turnstile-config.md` | Signed report + retest certificate; **`0` open Critical**, **`0` open High**; every Medium fixed or risk-accepted in writing; production proxy IP header + WAF/bot protection verified live. |
| **Gate 2 — Live TRAI-DLT SMS & WhatsApp** | Gate Packet §4.2; `16_PHASE...md` §4.2, §9 (`E-H08`, `E-H10`, `E-H11`) | **Not Started (`BLOCKED`)** | Test real registered TRAI-DLT Principal Entity/Sender/Templates (`OTP`, `BOOKING_CONFIRMED`, `WAITLIST_OFFER`) and Meta WhatsApp Cloud API on synthetic/staff handsets (zero PHI). Test `DELIVERED`, `FAILED`, retry-after-crash, duplicate/idempotency, `DEAD_LETTER`, `STOP` opt-out webhook/sync, and external scheduler calling `/api/cron/waitlist-expire` (HTTP `207`/`503` alerting). Verify `DevOnlyStubVerificationProvider` returns `503` when unset in prod. | Backend / Integrations Engineer + Telecom Ops | Product Lead / Ops Manager | `02-messaging/dlt-registration-summary.pdf`, `02-messaging/carrier-dlr-samples.md` (redacted phones), `02-messaging/cron-scheduler-logs.md`, `02-messaging/webhook-optout-proof.md` | >=1 carrier DLR per SMS template + live WhatsApp receipt; `NotificationDelivery` statuses & `NotificationConsent` withdrawal verified in DB; external cron running & alerting on non-`200`; zero silent mock fallback when live provider intended. |
| **Gate 3 — Current-Schema DR / PITR Drill** | Gate Packet §4.3; `16_PHASE...md` §4.3, §4.5; [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md) | **Stale (prior drills `6→8`, `12→16` only; `27`-mig `BLOCKED`)** | Rehearse on an isolated branch restored from a Neon `production` snapshot (`16` migs): apply `11` migrations (`#17–#27`), run `scripts/apply-privilege-separation.ts` (**without** `--create-local-roles`), validate `DOWNTIME_PROCEDURE.md`, verify `migrate status`, `verify:pg-objects`, `verify:privileges`, `verify:invariants`, `audit:verify:exports`, stream `scripts/export-audit-logs.ts` (`hims_audit_reader`, off-host `Ed25519` key) & verify zero-DB with `--require-signature`. Smoke-test restored app & delete temp branch. | Database Administrator / SRE Lead | Engineering Lead | `03-dr-pitr/dr-drill-report.md` (branch IDs, timestamps, measured RTO/RPO, command logs, cleanup confirmation) | Measured RTO & RPO within hospital target; all `5` post-restore verification scripts pass; offline Ed25519 audit verify passes with `DATABASE_URL=""`; `DOWNTIME_PROCEDURE.md` validated & temp branch deleted. |
| **Gate 4 — Neon Production Protection & SIEM (`E-M18`)** | Gate Packet §4.4; `16_PHASE...md` §2, §3 (`E-M18`), §4.4, §4.9, §4.10 | **Open Defect (`protected: false`, `schedule: []`, no SIEM)** | Enable `protected: true` and automated snapshot schedule on Neon `production` (`br-snowy-mountain-avv99u0g`); configure SSO/MFA & least-privilege IAM on Neon/Vercel (plus IP allowlists/private networking if on tier); deploy offsite WORM/S3 Object-Lock audit export + **`180`-day CERT-In SIEM archival**, KMS/HSM Ed25519 key custody/rotation, `NULL`-tenant `LOGIN_FAILED` monitoring, OpenTelemetry/uptime alerts, and NTP/app-vs-DB clock-skew monitoring. | Cloud / Database Administrator | Security Lead / Release Manager | `04-neon-siem/neon-protection-schedule.json`, `04-neon-siem/iam-mfa-attestation.md`, `04-neon-siem/siem-worm-180d-proof.md`, `04-neon-siem/alerting-monitoring-proof.md` | `protected: true` & non-empty automated snapshot schedule verified live; `180`-day external log retention & off-host key custody evidenced; alert drill fired & received. |
| **Gate 5 — India Residency (`ap-south-1`) & DPDP Act 2023** | Gate Packet §4.5; `16_PHASE...md` §4.6; [ENTERPRISE_READINESS_CHECKLIST.md](../compliance/ENTERPRISE_READINESS_CHECKLIST.md) | **Open Gap (currently `us-east-1` / `iad1`, no DPDP sign-off)** | Provision production DB & compute in India (`ap-south-1` / Mumbai or approved sovereign region) with zero unintended cross-border PHI replicas/logs. Map all subprocessors (cloud, SMS/WhatsApp, observability, backups) + sign DPAs. Complete DPDP Act 2023 assessment, Privacy Notice, DPO/grievance officer appointment, data-principal rights SOP (reconciled with statutory medical-record retention), 6-hour CERT-In breach runbook, and confirm zero `@hims.demo`/synthetic seed records in prod. *(Note: Mumbai hosting alone ≠ full DPDP compliance.)* | Privacy / Legal Counsel (DPO) + Infra Lead | Hospital Legal / Executive Sponsor | `05-residency-dpdp/region-attestation.md`, `05-residency-dpdp/signed-dpas-index.md`, `05-residency-dpdp/dpdp-assessment.pdf`, `05-residency-dpdp/privacy-notice-breach-sop.pdf` | Verified India region for primary DB/backups/runtime; all DPAs signed; DPO appointed; legal sign-off on DPDP & CERT-In processes; zero demo accounts/seed data confirmed. |
| **Gate 6 — Practicing Clinician Sign-Off (`CH-01`–`CH-07`)** | Gate Packet §4.6; [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md); `16_PHASE...md` §4.7 | **Not Started (`7/7 UNVALIDATED`)** | Practicing Doctor, Nurse, and Clinical Pharmacist (NOT the software author) execute hands-on synthetic walkthroughs for `CH-01`–`CH-07` (see §4 table below), confirm hospital SOP RBAC matrix (`E-M14`), review EN/HI patient-access wording natively, and perform manual assistive-tech check (`NVDA`, `VoiceOver`, `TalkBack`, 200% zoom, forced-colors). | Practicing Clinician(s) / Nurse / Pharmacist | Medical Director | `06-clinical/clinician-signoff.pdf` (reg. numbers, dates IST, synthetic test logs), `06-clinical/en-hi-review.md`, `06-clinical/at-manual-check.md`, `06-clinical/rbac-sop-approval.md` | Every row `CH-01`–`CH-07` signed with registration #, date, residual-risk decision; `E-M14` SOP, Hindi copy, and manual AT check approved. |

---

## 4. Clinical Hazard Validation Tracker (`CH-01`–`CH-07`)

> All `7` hazards remain **`UNVALIDATED`** until completed in [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md) by licensed practicing clinicians.

| Hazard | Potential Harm | Implemented Control (Verified in Code/PG) | Known Residual Limitation | Required Clinician Scenario | Approver | Status |
|---|---|---|---|---|---|---|
| **CH-01** | Wrong-patient charting / prescribing | `/consultations` form reset, `AbortController`/seq guard, Save blocked on load error, identity/allergy banner, server `appointment` ownership check | Workflow usability under real clinic rush requires human testing | Slow-network patient switch X → Y, check banner & disabled Save | Practicing Doctor | **`UNVALIDATED`** |
| **CH-02** | Prescribing against active allergy | NFKC/zero-width/hyphen folding, merged-source allergies, inorganic sulfate exclusion, `409` override + replay-proof `conflictDigest` | **`E-M10`:** 6-class dictionary (~49 terms) only; NOT a comprehensive drug-interaction DB | Test cross-class match, merged allergy, override rationale, and disclaimer clarity | Doctor + Pharmacist | **`UNVALIDATED`** |
| **CH-03** | Silent edit/delete of signed note | Signed `Consultation` immutable; append-only `ConsultationAmendment`; `hims_app` ACL + DB append-only triggers | Owner/superuser break-glass risk mitigated only by external audit exports | Attempt editing signed note; add addendum; inspect preserved original | Doctor + Medical Records | **`UNVALIDATED`** |
| **CH-04** | Cross-facility / unauthorized PHI leak | `37` forced-RLS tables, `NOBYPASSRLS` `hims_app`, hardened `SECURITY DEFINER` RPCs, `DOCTOR` care-relation (`CANCELLED` excluded) | **`E-M02`** code collision (`404` DoS); same-org multi-facility `updateUser` scope | Verify doctor isolation across facilities & unassigned/cancelled patients | Medical Director + Security | **`UNVALIDATED`** |
| **CH-05** | Fragmented history from duplicate UHID | Non-destructive merge (`FOR SHARE` locks), `PATIENT_MERGED` write blocks, merged allergies/meds on target, `ADMIN`-only clinical-review unmerge | Mixed `mergedAt` clock edge case under lock wait; `processDischarge`+unmerge barrier test backlog | Merge duplicates, check target 360°, attempt unmerge after post-merge vitals | Medical Records + Doctor | **`UNVALIDATED`** |
| **CH-06** | Implausible / unit-ambiguous vitals | Integer columns, `0.1 Cel` / `0.1 cm` tenths labels, SQL `CHECK` bounds, adult-only disclaimer, `<18y` amber `role="alert"` banner | **`E-M11`:** no pediatric/obstetric alert curves; space-free strict UCUM codes (`10*-1.Cel`) deferred to Phase 18 FHIR | Record normal/critical adult & `<18y` pediatric vitals; confirm warning clarity | Charge Nurse + Doctor | **`UNVALIDATED`** |
| **CH-07** | Unvalidated automated diagnosis / dosing | Zero LLM/CDS endpoints (`ADR-029`, `ADR-031`) | Governance rule: future CDS requires CDSCO review before merge | Confirm no automated diagnosis/dosing recommendations appear anywhere | Medical Director | **`UNVALIDATED`** |

---

## 5. Residual Technical & Deferred Backlog (Explicitly Tracked — Not Hidden)

These do **not** require blocking the **draft PR**, **but** must be explicitly **accepted, scheduled, or resolved** before production pilot sign-off (especially during Gate 1 VAPT / Gate 6 SOP review):

| Item(s) | Source | Category | Current Disposition | Pilot Decision Needed |
|---|---|---|---|---|
| **`E-H10` all-11-vars-unset caveat** | `16_PHASE...md` §9 | Config Safety | If ALL 11 SMS/WA vars are unset in prod, `getNotificationProvider()` still falls back to `DemoNoOpNotificationProvider` (unlike `getVerificationProvider()` throwing `503`) | Gate 2 requires real `SMS_DLT_*` configured; consider fail-closed env check post-pilot |
| **`E-H06` `NEW` waitlist bucket / `E-H08` cron latency** | `16_PHASE...md` §9 | Queue / UX | `NEW` acceptor vs `REMOTE`/`FOLLOW_UP` bucket before `releaseAt`; booking SMS latency = cron cadence | Accept for pilot (1–5 min cron) or enhance in Phase 18 |
| **`E-H09` Low notes / `E-H11` deadline flag** | `16_PHASE...md` §9 | Minor | Zod echoes unrecognized key *names*; `consentSource` polarity not cross-checked; final-facility reconcile omits `deadlineExceeded = true` | Accept as low-risk backlog |
| **`E-M02` / `E-M08` / `E-M10` / `E-M14`** | Gate Packet §2 | Product / SOP | Unique org-prefixed facility codes; intentional `409 EMAIL_EXISTS`; 6-class allergy DB; `ADMIN`/`RECEPTION` scope confirmation | Confirm operationally in Gate 5 / Gate 6 SOP |
| **`E-M04` exporter/verifier notes** | `16_PHASE...md` §14 | Audit Ops | Exporter streams `O(batch)` cleanly; uniform `hashVersion`, per-file rename, single-batch PG test, `readFileSync` verifier remain | Accept for pilot; add streaming verifier if archives grow multi-GB |
| **`E-M06` same-org multi-facility `updateUser`** | `16_PHASE...md` §12 | Multi-Tenancy | Cross-org isolated; same-org multi-facility admins still update global `User` fields | Accept for single-facility pilot |
| **`E-M12` `processDischarge`+unmerge PG test** | `16_PHASE...md` §8 | Test Gap | Code locks `FOR SHARE`; dedicated PG barrier test deferred | Optional Phase 18 test polish |
| **`E-L03`, `E-L04`, `E-L06`, `E-L08`, `E-L09`, `E-L11`, `E-L12`** | `16_PHASE...md` §3 | Low Hygiene | Parallel OTP cap, `AUTH_SECRET` fallback if `<16` chars, `canonicalize_jsonb` sci-notation, `doctor-service` global role, `verify-audit-exports` DB-row hash compare & `BEFORE TRUNCATE` triggers, cross-tenant advisory lock coupling, `priorMeds` 100/30d cap | Ensure `PHONE_HASH_SECRET`/`OTP_HASH_SECRET` >=32 bytes in Gate 4; triage rest with Gate 1 VAPT |
| **`X-Expected-Facility-Id` mount race / `STAFF_MFA`** | `16_PHASE...md` §10, §4.6 | Auth / UX | Missing header passes through (`AppShell` wraps mutations); `STAFF_MFA` enum unwired | Review in Gate 1 VAPT; schedule MFA before hospital-wide rollout |
| **Dev-only `effect <=3.22.0` (`GHSA-7589-6fvf-x4pw`)** | `audit-allowlist.json` | Supply Chain | Allowlisted until `2027-03-31` (`prisma -> @prisma/config`, never bundled in runtime). Note: `mysql2` (`GHSA-f763-mv98-7rv9`) **patched** to `3.27.0` in `f3acebc` | Re-check upstream fix before `2027-03-31` |
| **Load / soak on Phase 17 schema + `pg-staging` secrets** | `16_PHASE...md` §4.6, `ci.yml` | Perf / CI | Loopback E3-A ran `17,730` mixed reqs (`0% 5xx`); production-tier `30m+` `k6` soak & `PG_STAGING_*` nightly secrets pending | Run before high-volume rollout |

---

## 6. Production Database Migration & Rollback Acceptance Criteria (Phase C Only)

Execute **ONLY** after all Phase A & Phase B gates are marked `PASS` and written GO approval is signed in §7:

### Forward Cutover Acceptance (`16` → `27` migrations, delta = `11` `#17–#27`)
1. Neon `production` confirmed `protected: true`, `TimeZone = 'UTC'` (`SHOW TimeZone;`), and fresh pre-migration snapshot ID recorded.
2. Restore/PITR drill (Gate 3) already passed on a temporary branch with identical schema delta.
3. Maintenance window active; execute with `MIGRATION_DATABASE_URL` (`neondb_owner`, never from Vercel runtime):
   - `npx prisma migrate deploy` → applies exact **`11`** pending migrations (`#17–#27`), exit `0`.
   - `npx prisma migrate status` → `Database schema is up to date!` (`27` migrations).
   - `npx tsx scripts/apply-privilege-separation.ts` (**without** `--create-local-roles`!) → exit `0`. *(Mandatory — `ci.yml` `release` job omits this step.)*
   - `npm run verify:pg-objects` → `37` forced-RLS tables, `13` enabled triggers, pinned `search_path`.
   - `npm run verify:privileges` → `hims_app` (`38` tables, `12` helpers, `0` `_prisma_migrations`), `hims_audit_reader` (`AuditLog` + `AuditExport` `SELECT`-only, `0` functions).
   - `npm run verify:invariants` + `npm run audit:verify:exports` → exit `0`.
4. Only then promote/repoint Vercel Production Branch to the approved release commit and run synthetic smoke checks (`/api/health` `200`, login, CSP nonce, zero `42501`/`500` in logs).

### Rollback Acceptance Criteria
- **App-only rollback (schema compatible):** Instant Vercel rollback to previous known-good deployment (`release/production` @ `06c03ca` only while DB is still at `16` migrations).
- **Schema rollback (if `#17–#27` applied and cutover aborted):** Do **NOT** blindly run `rollback-*.sql` on live PHI without data-loss assessment. Prefer **Neon PITR / pre-migration snapshot restore** (verified in Gate 3) to guarantee clean rollback to `16` migrations; note `12/12` `prisma/sql/rollback-*.sql` scripts are rehearsed sequentially on synthetic PG 18.6 only (`ON_ERROR_STOP=1`, preserving `f|t|f|f` privilege posture).

---

## 7. Final GO / NO-GO Release Checklist

> Release status remains **`NO-GO` (`FAIL`)** until **every** box below is checked, evidenced in `docs/operations/evidence/`, and signed by its independent approving authority.

- [ ] **Phase A Containment:** Freeze active; `MIGRATION_DATABASE_URL` absent/protected; Vercel Production Branch decoupled to `release/production` (`06c03ca`); Draft PR CI (`verify`, `pg-verify`, `browser-verify`) green; env inventory verified.
- [ ] **Gate 1 (VAPT):** Signed report + retest certificate (`0` Crit, `0` High, Med closed/accepted), WAF/proxy IP live.
- [ ] **Gate 2 (TRAI-DLT / WhatsApp):** Real carrier DLRs, WhatsApp receipts, `STOP` opt-out, external cron alerting (`207`/`503`).
- [ ] **Gate 3 (DR / PITR):** `16→27` restore drill passed within target RTO/RPO, `DOWNTIME_PROCEDURE.md` validated, offline `Ed25519` verify passed, temp branch deleted.
- [ ] **Gate 4 (Neon `E-M18` / SIEM):** `protected: true`, automated snapshots, IAM/MFA, `180`-day WORM/SIEM archival, monitoring/clock-skew alerts active.
- [ ] **Gate 5 (India / DPDP):** `ap-south-1` residency verified, DPAs signed, DPO + Privacy Notice + breach SOP approved, zero `@hims.demo`/seed data.
- [ ] **Gate 6 (Clinical `CH-01`–`CH-07`):** Practicing clinician/nurse/pharmacist sign-off table completed + `E-M14` SOP + EN/HI + manual AT checks passed.
- [ ] **Residual Backlog Disposition:** Every row in §5 marked `ACCEPTED`, `FIXED`, or `SCHEDULED` by Release Manager.

| Authority | Name & Org | Decision | Date (IST) | Signature / Ref |
|---|---|---|---|---|
| Project Owner / Release Manager | _Pending_ | `NO-GO (HOLD)` | _Pending_ | _Pending_ |
| Engineering Lead | _Pending_ | `NO-GO (HOLD)` | _Pending_ | _Pending_ |
| External VAPT Lead | _Pending_ | `NO-GO (HOLD)` | _Pending_ | _Pending_ |
| Database / SRE Lead | _Pending_ | `NO-GO (HOLD)` | _Pending_ | _Pending_ |
| Legal / DPO | _Pending_ | `NO-GO (HOLD)` | _Pending_ | _Pending_ |
| Medical Director / Practicing Clinician | _Pending_ | `NO-GO (HOLD)` | _Pending_ | _Pending_ |
