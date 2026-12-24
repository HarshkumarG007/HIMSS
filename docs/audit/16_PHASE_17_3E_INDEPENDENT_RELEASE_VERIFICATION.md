# Slice 17.3-E — Independent Release Verification & Reconciliation Report

**Audit Date:** 2026-12-19 (IST)  
**Original Target Branch & Baseline Commit:** `feat/himss-2-clinical-foundation` @ `3f4eb11` *(historical snapshot — see Reconciliation Table immediately below for current closure status through `main` `01c6245` & Track 3 `feature/e3-auth-security-hardening`)*  
**Immutable Refs Verified at Audit Time:** `main` = `06c03ca` · tag `v0.1.0-rc.1` = `083dea5` (peels to `06c03ca`)  
**Current Refs (`2026-12-23`):** `main` = `01c6245` (`v0.2.0-rc.2`, PR `#3` merged) · `release/production` = `06c03ca` (frozen) · Track 3 = `feature/e3-auth-security-hardening` *(local, unpushed; see [17_TRACK3_SECURITY_REVIEW.md](17_TRACK3_SECURITY_REVIEW.md))*

> **IMPORTANT — Read This Before Treating Section 3 as Open Bugs:** Section 3 below is preserved unmodified as the historical audit record against **`3f4eb11`**. Nearly all confirmed code defects were fixed and verified in subsequent commits (`E1`–`E3-E` + `Track 3`). Do **not** cite `3f4eb11` defects as live bugs without checking the table below. **Real-patient production verdict remains `FAIL` (`HARD HOLD`)** solely due to open external/clinical/regulatory/infrastructure gates (`CH-01`–`CH-07`, VAPT, live carrier/cron, India PG18 residency + `E-M18`, WORM/180-day SIEM, DPDP counsel).

### Quick Defect-to-Commit Reconciliation (`3f4eb11` → `main` `01c6245` / Track 3)

| ID(s) | Current Status | Fix Commit(s) | Primary Regression Test / Evidence |
|---|---|---|---|
| **E-C01** | `VERIFIED_FIXED` | `7e977cd`, `eda10eb`, `fde536a` | `batch-e1-regressions.test.ts`, `batch-e1-regressions.pg.test.ts`, `verify_browser_e2e.py` |
| **E-H01** | `VERIFIED_FIXED` | `7e977cd`, `218e017` | `batch-e1-regressions.test.ts`, `verify:privileges` (`privilege-separation.sql` preserves both org & facility RPCs) |
| **E-H02** | `VERIFIED_FIXED` | `7e977cd` | `batch-e1-regressions.test.ts`, `batch-e1-regressions.pg.test.ts` (domain-separated HMACs) |
| **E-H03** | `VERIFIED_FIXED` | `7e977cd` | `batch-e1-regressions.pg.test.ts` (single-tx OTP verify → `guest_cap` lock → book → consume) |
| **E-H04** | `VERIFIED_FIXED` | `7e977cd` | `rate-limit.test.ts` (`503 PROXY_IP_NOT_CONFIGURED` fail-closed in prod) |
| **E-H05** | `VERIFIED_FIXED` | `d2c8c41` | `batch-e2-regressions.pg.test.ts` (requires `Consultation` before `COMPLETE`) |
| **E-H06** | `VERIFIED_FIXED` | `d2c8c41`, `accc152` | `batch-e2-regressions.test.ts`, `batch-e2-regressions.pg.test.ts` (unexpired `OFFERED` reserves seat) |
| **E-H07 / E-H08** | `VERIFIED_FIXED` | `d2c8c41`, `accc152` | `batch-e2-regressions.pg.test.ts` (durable `NotificationDelivery` outbox & real channel/recipient) |
| **E-H09** | `VERIFIED_FIXED` | `d2c8c41`, `accc152`, `87447bc` | `notifications-consent-route.test.ts`, `batch-e2-regressions.test.ts` (consent API + canonical mobile) |
| **E-H10** | `CODE_FIXED` *(Gate 2 live carrier pending)* | `d2c8c41`, `8ed9285` | `batch-e2-regressions.test.ts` (`UnconfiguredProductionNotificationProvider` fails closed in prod) |
| **E-H11** | `CODE_FIXED` *(Gate 2 external cron pending)* | `d2c8c41` | `batch-e2-regressions.test.ts` (`maxDuration = 60`, returns `207`/`503` on failure) |
| **E-H12a / E-H12b** | `VERIFIED_FIXED` | `d2c8c41`, `7e977cd` | `batch-e2-regressions.pg.test.ts`, `batch-e1-regressions.pg.test.ts` |
| **E-M01** | `VERIFIED_FIXED` | `7e977cd` | `batch-e1-regressions.pg.test.ts` (zero `40P01` deadlocks) |
| **E-M02** | `ACCEPTED_BOUNDARY` | — | Operational unique org-prefixed `Facility.code` for single-org pilot |
| **E-M03** | `VERIFIED_FIXED` | `d2c8c41` | `batch-e2-regressions.test.ts` (canonical phone normalization + NFKC-before-regex) |
| **E-M04** | `VERIFIED_FIXED` | `1d05601`, `34714fa`, `3ab31c7`, `8ed9285`, Track 3 fix | `audit-export-service.test.ts`, `track3-streaming-verifier.test.ts`, `audit-export.pg.test.ts` |
| **E-M05** | `VERIFIED_FIXED` | `d2c8c41` (mig `#27`) | `batch-e2-regressions.pg.test.ts` (`AND d."active" = true`) |
| **E-M06** | `VERIFIED_FIXED` | `2c7ea29`, `7f390b1`, `218e017`, Track 3 fix | `batch-e3c.test.ts`, `phase17-3c-identity-auth.pg.test.ts` (cross-org + same-org + inactive memberships) |
| **E-M07** | `VERIFIED_FIXED` | `7e977cd` | `session-revocation.test.ts` (`logout` checks `sessionVersion: payload.ver ?? 1`) |
| **E-M08** | `ACCEPTED_BOUNDARY` | — | `409 EMAIL_EXISTS` contract retained for internal staff onboarding |
| **E-M09** | `VERIFIED_FIXED` | `accc152` | `scripts/purge-expired-otps.ts` (owner-only dry-run default batched purge) |
| **E-M10** | `OPEN_CLINICAL_BOUNDARY` *(Gate 6)* | — | Deterministic 6-class (~49-term) screening baseline only; UI disclaimer displayed |
| **E-M11** | `PARTIAL` *(disclosure fixed; curves Gate 6)* | `3ab31c7` | `UCUM_VITALS_UNITS` (`0.1 Cel`, `0.1 cm`) + adult-only disclaimer + `<18y` amber banner |
| **E-M12** | `VERIFIED_FIXED` | `7e977cd`, `8ed9285` | `batch-e1-regressions.pg.test.ts` (`lockPatientForShare` in amend + discharge barrier test) |
| **E-M13** | `VERIFIED_FIXED` | `2c7ea29`, `7f390b1` | `batch-e3c.test.ts` (`CANCELLED` appts excluded; merged source IDs included) |
| **E-M14** | `ACCEPTED_BOUNDARY` *(Hospital SOP)* | — | Confirm `ADMIN`/`RECEPTION` clinical-write scopes against buyer hospital SOPs |
| **E-M15** | `VERIFIED_FIXED` | `d2c8c41`, Track 3 fix | `idemKeyRef` preserved across retries; `demoOtpNotice` gated on `isDemoOtpMode` |
| **E-M16 / E-M17** | `VERIFIED_FIXED` | `d2c8c41`, `f214a12` | Sanitized `[API_ERROR]` (no raw Prisma/PII text); `.env.example` documents all runtime keys |
| **E-M18** | `EXTERNAL_GATE_PENDING` *(Gate 4 / 5)* | — | Neon `free_v3` blocks `protected: true` (`HTTP 422`); zero Neon India regions (`ap-south-1` required at sale) |
| **E-L01 / E-L07** | `VERIFIED_FIXED` | `d2c8c41` (mig `#27`) | `verify:pg-objects` (`prevent_audit_log_mutation` pinned `search_path`, org-bound `resolve_kiosk_device`) |
| **E-L02** | `VERIFIED_FIXED` | `6bd94aa`, `6e11ec6`, Track 3 fix | `e3a1-isolation-demo.test.ts` (`sessionVersion`, active org/fac/membership/doctor, MFA policy) |
| **E-L11** | `VERIFIED_FIXED` | Track 3 fix | `src/lib/db-locks.ts` (`lockPatientIdentity` scoped by `organizationId:facilityId`) |
| **CI on PRs** | `VERIFIED` *(note)* | `.github/workflows/ci.yml` | PR `#1` (`51244820858`) & PR `#3` (`51310209313`) both ran `verify`, `pg-verify`, `browser-verify` (`3/3` green) |

---  
**Live Read-Only Inspection Targets:** Neon dev branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, PG 18.7, synthetic data only) and Neon project branch/snapshot metadata (`raspy-fire-63347580`). Zero production writes, zero Vercel deployments, zero real patient PHI.  
**Independent Reviewers:**
- **Reviewer A** (`46a60a25-9f30-44b4-b8a2-44d28df57210`, read-only): Auth, OTP, Session/Cookies, CSRF/Origin, RLS, `SECURITY DEFINER`, Audit Integrity v1/v2, RBAC & Locking
- **Reviewer B** (`8bfbbe72-5b7e-41b9-bee7-1d45c6c3f15a`, read-only): Clinical Safety, Patient Identity/Merge/Unmerge, Waitlist/Queue Integrity, Notifications/Consent, Scheduler/DR/Observability, CI & Supply Chain
- **Coordinator Cross-Verification:** Direct read-only source verification of all Critical & High defects, live read-only Neon MCP catalog/metadata queries, and `npm run audit:deps`.

---

## 1. Executive Verdict

> **Overall Verdict: `FAIL` for real-patient pilot onboarding; `FAIL` for advancing `3f4eb11` directly to a controlled staging pilot without targeted remediation.**

Automated checks passing at `3f4eb11` (`180/180` unit/integration tests, `25/25` real PG tests, schema parity, invariants) **do not establish pilot or production readiness**. Two independent read-only adversarial reviews uncovered **`1` Critical**, **`13` High**, **`18` Medium**, and **`12` Low** deduplicated defects (with key findings independently confirmed directly in source code and live read-only PostgreSQL catalogs), alongside substantial **missing operational, carrier, DR, regulatory, and clinician sign-off evidence**.

All **7** clinical hazards (`CH-01`–`CH-07`) in [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md) remain strictly **`UNVALIDATED`**.

### Non-Negotiable Release Boundary
- Passing stub/mock tests (`DevOnlyStubVerificationProvider`, mocked SMS/WhatsApp adapters) does **not** certify production authentication or clinical delivery.
- No production migration, real patient PHI, or Vercel deployment may proceed until **Batches E1 & E2** below are fixed and re-verified, and external gates (Batch E3 / Human Sign-Offs) are completed.

---

## 2. Live Read-Only Evidence Summary (Observed at `3f4eb11`)

| Check | Observed Live Output |
|---|---|
| Git refs | `HEAD` = `3f4eb11`, `main` = `06c03ca`, `v0.1.0-rc.1` = `083dea5` (`06c03ca`), clean baseline |
| `npm run audit:deps` | `AUDIT DEPS OK: critical=0, unallowlistedHigh=0, expiredAllowlist=0, allowlistedHigh=1` (`GHSA-7589-6fvf-x4pw`, dev-only `prisma -> @prisma/config -> effect`, expires `2027-03-31`) |
| `himss2-dev` RLS catalog | `37` tables with `rowsecurity=true, force_rls=true` and active policies; `3` expected tables without RLS (`AuditChainState`, `LoginAttempt`, `_prisma_migrations`) |
| `himss2-dev` roles | `hims_app` & `hims_audit_reader`: `rolsuper=false, rolbypassrls=false, rolcreatedb=false, rolcreaterole=false, rolcanlogin=true`; `neondb_owner`: `rolbypassrls=true` (expected owner boundary) |
| `himss2-dev` `SECURITY DEFINER` grants | All `14` `prosecdef=true` functions pin `search_path=public, pg_temp`; `PUBLIC` has `EXECUTE=false` on all `14`; `hims_audit_reader` has `EXECUTE=false` on all `14`; `hims_app` currently has `EXECUTE=true` on `12` runtime helpers (incl. `user_has_other_org_membership`, **but** see `E-H01` re-apply bug!) |
| `himss2-dev` triggers | `13` non-internal triggers all `tgenabled='O'` (enabled). Note: `prevent_audit_log_mutation` (`prosecdef=false`) has `proconfig=null` (`E-L01`) |
| `himss2-dev` data state | `AuditChainState`: `lastSeq=180, highWaterSeq=923`; `AuditLog`: `180` rows (`hashVersion=1`, `min=1, max=180`, `6` `LOGIN_FAILED` with NULL tenant); `AuditExport`: `11` rows; `OtpChallenge`/`NotificationConsent`/`NotificationDelivery`/`WaitlistEntry`/`PatientMergeLog`: `0` rows; `LoginAttempt`: `15` rows |
| `himss2-dev` defect-exposure counts | `dup_flag_phonehash=0`, `guest_ref_appts=0`, `dup_fac_codes=0`, `inactive_doc_active_fm=0`, `role_active_drift=0` (clean synthetic baseline; defects are code-level and trigger on use) |
| Neon branches & backups (`raspy-fire-63347580`) | `4` branches (`production`, `himss2-dev`, `audit-staging`, `pre-increment2-20261219`); **`production` has `protected: false`**; `get_snapshot_schedule(production)` = **`{"schedule": []}`**; `1` manual snapshot (`snap-fancy-fire-avkssov1`, `2026-12-18T09:38:09Z`) |

---

## 3. Confirmed Defects (Deduplicated & Reconciled)

Column **Direct Check** indicates whether the Coordinator personally re-read the exact code/SQL lines after subagent reporting (`Confirmed`) vs verified by reviewer citation only (`Reviewer-Cited`).

### Critical (1)

| ID | Source | Verified | Title & Evidence | Failure / Risk Scenario | Minimal Remediation |
|---|---|---|---|---|---|
| **E-C01** | B-01 | **Confirmed** | **Wrong-patient charting risk on `/consultations`** (`src/app/(dashboard)/consultations/page.tsx:120-186`) | `useEffect` on `selectedId` never resets form fields or `allergyConflict`, has no `AbortController`/request-seq guard, and swallows errors with `.catch(() => {})` (`:185`). Switching from Patient X → Y during a slow/failing fetch renders Patient X's diagnosis/notes/Rx under Patient Y's header; saving writes them to Patient Y (**CH-01**). Also lacks persistent `PatientIdentityBanner` (Age/Sex/Active Allergies). | Synchronously clear form + `allergyConflict` on `selectedId` change, add `AbortController`/sequence guard, surface load errors with Save disabled, and add persistent identity/allergy banner. |

### High (13 — `E-H12` splits `B-10` and `B-11`)

| ID | Source | Verified | Title & Evidence | Failure / Risk Scenario | Minimal Remediation |
|---|---|---|---|---|---|
| **E-H01** | A-01 | **Confirmed** | **`privilege-separation.sql` omits `user_has_other_org_membership(text)`** (`prisma/sql/privilege-separation.sql:44,152-188`; `src/services/user-service.ts:231`) | Currently granted in `himss2-dev` by Migration #25, **but** line 44 revokes ALL functions and lines 152–188 omit re-granting `user_has_other_org_membership(text)`. Running `npm run db:privileges:apply` breaks every `PATCH /api/users/[id]` with `42501` and fails `verify:privileges`. | Add conditional `REVOKE ... FROM PUBLIC, "hims_audit_reader"` + `GRANT EXECUTE ... TO "hims_app"` block for `public.user_has_other_org_membership(text)`. |
| **E-H02** | A-02 / B-17 | **Confirmed** | **Unsalted SHA-256 of 10-digit phone in `AuditLog` & `Appointment`** (`src/services/patient-access-service.ts:199,427`) | `SELF_SERVICE_DUPLICATE_FLAGGED` writes `hashOpaqueToken(canonicalPhone)` into `AuditLog.details.phoneHash` (visible to zero-PII `hims_audit_reader` & exports), and `Appointment.guestRefHash` uses unsalted SHA-256 right beside `hashPhoneHmac(canonicalPhone)` (`:428`). Reversible offline across `~9×10^9` Indian mobile numbers. | Switch both to `hashPhoneHmac(canonicalPhone)` with a transition compatibility window/backfill for active `REMOTE_GUEST` bookings. |
| **E-H03** | A-03 / B-07 | **Confirmed** | **Premature OTP burn, broken idempotency & guest-cap TOCTOU** (`src/services/patient-access-service.ts:436-563`) | `verifyAndConsumeOtpChallenge` (`:436`) and `recordNotificationConsent` (`:443-458`) commit before `idempotencyKey` replay (`:470`), cap check (`:518`), `matchOrCreatePatient` (`:535`), and `issueTokenForSlot` (`:547`). Worse, `pg_advisory_xact_lock("guest_cap:...")` (`:464`) releases at `:533` **before** inserting the appointment at `:547`. Concurrent requests with distinct OTPs bypass `maxActiveGuestBookingsPerPhone`, failed bookings burn OTPs, and idempotent retries return `401`. | Acquire `guest_cap` advisory lock inside the same tx as `issueTokenForSlotInTx`; validate/consume OTP atomically with booking (keeping failed-attempt increment committed in its own tx); check idempotency replay before burning OTP; write consent only after booking commits. |
| **E-H04** | A-04 | **Confirmed** | **`extractClientIp` `"unknown"` fallback breaks login IP throttle & enables global guest DoS** (`src/lib/rate-limit.ts:40-78,312,478`; `src/services/patient-access-service.ts:392,430,789`) | Outside Vercel (`VERCEL=1`) or explicit proxy header config, `extractClientIp` returns `"unknown"`. Login skips `ipKey` burst throttling entirely (enabling bcrypt CPU + `AuditChainState`-serialized global `AuditLog` flood), while all public guest rate limits collapse onto one `"unknown"` bucket (20–25 req locks out all users globally). | Require/startup-check proxy IP configuration in production; avoid collapsing all unknown-IP callers into a single global guest lockout bucket; cap anonymous `LOGIN_FAILED` `AuditLog` bursts separately. |
| **E-H05** | B-02 | **Confirmed** | **Queue `COMPLETE` locks out physician charting** (`src/services/queue-service.ts:1156-1182`; `src/services/consultation-service.ts:113-118`) | Clicking `COMPLETE` on a `QueueToken` updates `Appointment.status = "COMPLETED"` with zero `Consultation` record, causing subsequent `saveConsultation` calls to reject with `409 CONSULTATION_LOCKED`. | Require an existing `Consultation` for `COMPLETE` (or add an explicitly audited administrative close-without-note override) and route clinicians to `/consultations` to complete visits. |
| **E-H06** | B-03 | **Confirmed** | **`offerWaitlistVacancy` never reserves seat in `SlotInstance`** (`src/services/waitlist-service.ts:149-161`; `src/services/queue-service.ts:233`) | `offerWaitlistVacancy` checks `used + activeOffers < effectiveCapacity` without reserving a seat on `SlotInstance`. Walk-in/kiosk/remote bookings ignore `WaitlistEntry.OFFERED` and steal offered seats, causing `409 SLOT_FULL` on acceptance. | Account for active unexpired `OFFERED` waitlist rows (or CHECK-guarded `waitlistReserved` counter) inside `selectQuotaBucket` / `issueTokenForSlotInTx`. |
| **E-H07** | B-04 | **Confirmed** | **Waitlist notification outbox hardcodes `IN_APP` / `"waitlist"` / `"OFFER"`** (`src/services/waitlist-service.ts:218-235,361-368`) | `recipientPhone` is never passed/resolved, so `enqueueWithConsent` rejects external SMS/WhatsApp waitlist offers even with valid carrier credentials. | Store target channel + masked recipient (consent-checked at offer time), resolve phone securely in retry worker, and pass real slot/token details. |
| **E-H08** | B-05 | **Confirmed** | **Fire-and-forget SMS booking confirmation (`void enqueueWithConsent`)** (`src/services/patient-access-service.ts:580-591`) | Runs detached after booking commits with no `after()`, no `NotificationDelivery` outbox row, and no retry/DLQ. Serverless isolates terminate post-response and silently drop confirmations; `whatsappConsent` sends nothing. | Persist a `NotificationDelivery` `PENDING` outbox row inside the booking transaction and dispatch via durable worker / `after()` + cron sweep. |
| **E-H09** | B-06 | **Confirmed** | **Consent opt-out promised with zero API/UI route + silent opt-out overwrite** (`src/lib/i18n/patient-access.ts:93`; `src/components/RemoteBookingFlow.tsx:98,181`; `src/services/patient-access-service.ts:443-458`) | Zero `consent` / `opt-out` / `webhook` API routes exist despite UI promising *"opt out anytime at reception"*. Meanwhile `RemoteBookingFlow` initializes `smsConsent: false` and sends it on every submit, silently overwriting prior `optedIn: true` records even when booking fails. | Add authenticated reception opt-out + OTP-verified public withdrawal endpoints (plus carrier `STOP` webhook), and send `smsConsent: false` only on explicit withdrawal, not unticked optional checkbox. |
| **E-H10** | B-08 | **Confirmed** | **Broken external SMS/WhatsApp provider adapter contracts** (`src/lib/notification-provider.ts:216-242,271-295,316-334`) | `WhatsAppBusinessAdapter` passes 10-digit phone without `91`/E.164, sends unsupported `Idempotency-Key`, and polls non-existent Meta GET status endpoint; `CompositeNotificationProvider.reconcileStatus` always routes to `SMS_DLT_STATUS_URL` when set (misrouting WhatsApp IDs) and silently falls back to `DemoNoOpNotificationProvider` with `isDemoStub: false`. | Normalize E.164 per provider, pass `channel`/`provider` into `reconcileStatus`, add signed Meta/DLT delivery webhook endpoints, and fail explicitly rather than silent no-op on partial config. |
| **E-H11** | B-09 | **Confirmed** | **Waitlist expiry cron unscheduled, no `maxDuration`, silent `200` on 100% failure** (missing `vercel.json`; `src/app/api/cron/waitlist-expire/route.ts:44-64`; `src/services/waitlist-service.ts:967-969`) | No `vercel.json` schedules `/api/cron/waitlist-expire`; no `maxDuration` export; `runScheduledWaitlistExpiryAllFacilities` swallows errors in `catch { facilitiesFailed += 1; }`; route returns HTTP **`200`** even when 100% of facilities fail. | Configure verified external scheduler / `vercel.json`, export `maxDuration`, emit structured non-PII error logs per failed facility, and return `207`/`503` when `facilitiesFailed > 0`. |
| **E-H12** | B-10 / B-11 | **Confirmed** | **Notification recovery bugs (`B-10`) & stranded active queue tokens (`B-11`)** (`src/services/waitlist-service.ts:327-335,420-480`; `src/services/queue-service.ts:964-1065,1148-1155`) | *(Split cleanly in remediation; tracked together here or separate `E-H12`/`E-H13` — note count below is `13` High items if split!)* **(a) `B-10`:** Stale `PENDING` reclaim lacks `attempts < maxAttempts` (infinite retry); `reconcileExternalNotificationDeliveries` lacks `SKIP LOCKED`, sets `reconciledAt: now` on `FAILED` (strands retry key/reconciliation), and risks 250s/facility timeout. **(b) `B-11`:** `callNextToken` and `START_CONSULT` overwrite `QueueSession.currentTokenId` without checking existing `CALLED`/`IN_CONSULTATION` tokens, stranding active patients. | **(a)** Add `attempts < maxAttempts` + dead-lettering, add `SKIP LOCKED`, mint retry-specific key & reset `reconciledAt`, enforce wall-clock budget. **(b)** Block overwriting active `IN_CONSULTATION` (or require `HOLD`/`COMPLETE`/`NO_SHOW`, or surface all active tokens in UI). |

*(Correction to executive tally: counting `B-10` and `B-11` separately gives **`13` High** confirmed defects: `E-H01`–`E-H11`, `E-H12a` (`B-10`), `E-H12b` (`B-11`).)*

### Medium (18)

| ID | Source | Verified | Title | Evidence |
|---|---|---|---|---|
| **E-M01** | A-05 | Reviewer-Cited | `40P01` deadlock: `updatePatient` (`FOR UPDATE`→advisory) vs `matchOrCreatePatient` (advisory→`FOR SHARE`) | `src/services/patient-service.ts:458-481` vs `src/services/patient-access-service.ts:107-121` |
| **E-M02** | A-06 | Reviewer-Cited | Cross-tenant `Facility.code` collision DoS (ambiguous code returns `404` for both orgs) | `20261226000000:126-153`; `20261220000000:30` |
| **E-M03** | A-07 / B-18 | Reviewer-Cited | Phone normalization bypass (`0091...`, `+091...`, leading zeros, `"-------"`) + no DB trigger maintaining canonical columns | `src/lib/patient-identity.ts:6-15`; `src/validators/patient-access.ts:3` |
| **E-M04** | A-08 / B-20 | **Confirmed** | Audit export stamps `hashVersion: 2` uniformly over v1 rows; HTTP export doubles payload (`jsonlContent` + `records`, 4.5 MB risk) & marks `COMPLETE` before delivery; CLI loads entire `AuditLog` in memory with non-atomic write | `src/services/dashboard-service.ts:221-222,315,367-411`; `src/lib/audit-export.ts:369-393`; `scripts/export-audit-logs.ts:86-111,164,178-183` |
| **E-M05** | A-09 | Reviewer-Cited | `lookup_user_for_login` and `load_session_user_context` omit `AND d."active" = true` (deactivated `Doctor` retains session `doctorId`) | `20261220000000_multi_tenant_rls_foundation/migration.sql:337,387-390` |
| **E-M06** | A-10 | Reviewer-Cited | `updateUser` checks global `User.role` (not `FacilityMembership.role`) for last-admin lock, drops `name` & returns global `role` on multi-org updates, allows Org A1 admin to alter/disable Org A2 member | `src/services/user-service.ts:185-218,252-363` |
| **E-M07** | A-11 | **Confirmed** | `POST /api/auth/logout` bumps `sessionVersion` without checking `payload.ver === db.sessionVersion` (revoked-token forced-logout replay) | `src/app/api/auth/logout/route.ts:16-34` |
| **E-M08** | A-12 | Reviewer-Cited | `createUser` leaks cross-org staff email existence via `409 EMAIL_EXISTS` | `src/services/user-service.ts:59-65,122-133` |
| **E-M09** | A-13 / B-26 | Reviewer-Cited | Unbounded `OtpChallenge` table growth (no `DELETE` grant for `hims_app`, no owner purge job) | `20261229000000:115-120` |
| **E-M10** | B-12 | Reviewer-Cited | Allergy screening covers only 6 classes (~49 terms), misses beta-lactam cross-reactivity & Indian brands, skips 4-char prefix (`dolo`), and duplicate-med check uses exact equality only | `src/lib/clinical-safety.ts:29-87,144,178,207-224` |
| **E-M11** | B-13 | Reviewer-Cited | Adult-only vitals thresholds (no `ageYears`) + 10× UCUM scale mismatch (`tempCelsiusTenths: "Cel"`, `heightCmTenths: "cm"`) advertised as *"UCUM Units"* | `src/lib/clinical-safety.ts:15-24,300-373`; `src/components/Patient360Panel.tsx:210,497` |
| **E-M12** | B-14 | Reviewer-Cited | `createConsultationAmendment` & `processDischarge` omit `lockPatientForShare`; `matchOrCreatePatient` locks `exact.id`→`primaryId` unsorted (deadlock risk) | `src/services/clinical-safety-service.ts:313-360`; `src/services/discharge-service.ts:107-249`; `src/services/patient-access-service.ts:129-131` |
| **E-M13** | B-15 | Reviewer-Cited | Care-relation & Patient 360 inconsistencies: `getPatientProfile` accepts `CANCELLED` appts; `getPatient360View` hides other doctors' recent meds/consults & omits `mergedFrom` in care check | `src/services/patient-service.ts:214`; `src/services/clinical-safety-service.ts:40-77,742-775` |
| **E-M14** | B-16 | Reviewer-Cited | Non-clinical `ADMIN` holds `allergies:write`/`vitals:write`/`consultations:read`/`queue:escalate`; `RECEPTION` holds `vitals:write`/`discharge:process` (confirm against hospital SOP) | `src/lib/rbac.ts:54-129` |
| **E-M15** | B-19 | **Confirmed** | `RemoteBookingFlow` calls `makeIdemKey()` on every submit (defeats retry deduplication) and unconditionally displays `demoOtpNotice` | `src/components/RemoteBookingFlow.tsx:182,257` |
| **E-M16** | B-21 | Reviewer-Cited | Alerting is `console.error`-only; raw error messages logged via `console.error("[API_ERROR]", rawMessage)` risk PII/query leakage | `src/lib/api-response.ts:208-228`; `src/app/api/health/route.ts:16-27` |
| **E-M17** | B-22 | Reviewer-Cited | `.env.example` omits `27` of `35` `process.env.*` keys referenced in `src/` (incl. `CRON_SECRET`, `APP_ORIGIN`, `COOKIE_SECURE`, `OTP_PROVIDER`, `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`, `SMS_DLT_*`, `WHATSAPP_*`) | `.env.example:1-25` |
| **E-M18** | Live Neon | **Confirmed** | Neon `production` branch (`br-snowy-mountain-avv99u0g`) has `protected: false` and zero automated snapshot schedule (`schedule: []`), with only `1` manual snapshot (`2026-12-18`) | Live Neon MCP `list_branches` & `get_snapshot_schedule` |

### Low (12)

| ID | Source | Summary |
|---|---|---|
| **E-L01** | Live SQL | `public.prevent_audit_log_mutation()` (`prosecdef=false`, attached to `trg_audit_log_immutable`) has `proconfig: null` instead of pinned `search_path=public, pg_temp` like all other 17 functions. |
| **E-L02** | A-14 | `POST /api/auth/switch-facility` re-reads `dbUser.sessionVersion` without verifying equality to caller JWT `ver` or `FacilityMembership.active` inside tx (`switch-facility/route.ts:15,25-70`). |
| **E-L03** | A-15 | Concurrent `issueOtpChallenge` calls lack per-`(tenant, phoneHash, purpose)` lock, allowing parallel active challenges up to rate-limit cap (`otp-service.ts:73-103`). |
| **E-L04** | A-16 / B-23 | `otp-crypto.ts` falls back to `AUTH_SECRET` if `PHONE_HASH_SECRET`/`OTP_HASH_SECRET` is `<16` chars (rotating `AUTH_SECRET` invalidates stored `NotificationConsent.phoneHash`), and lacks key-version column or 16–31 char warning. |
| **E-L05** | A-17 | `NotificationConsent` mutations emit zero `AuditLog` entries (`notification-consent-service.ts:7-60`). |
| **E-L06** | A-18 | `canonicalize_jsonb` / `COLLATE "C"` vs JS `Object.keys().sort()` / `JSON.stringify` diverge on scientific-notation numbers (`>=1e21`, `<1e-6`) and non-BMP object keys. |
| **E-L07** | A-20 | `resolve_kiosk_device` joins `Facility` without `AND f."organizationId" = kd."organizationId"` (`20261222000000:218`). |
| **E-L08** | A-21 | `doctor-service.ts:88,154` checks global `user.role !== "DOCTOR"` instead of `FacilityMembership.role`. |
| **E-L09** | A-22 | `verify-audit-exports.ts` does not compare export hashes against DB `AuditLog.prevHash`/`recordHash`; `audit_log_purge_sync` permits deleting all rows when `0` `COMPLETE` `AuditExport` rows exist; zero `BEFORE TRUNCATE` triggers on the 10 append-only tables. |
| **E-L10** | A-23 | Outbound SMS/WhatsApp adapters do not enforce `https://` scheme on configured gateway URLs. |
| **E-L11** | A-24 | `lockPatientIdentity` advisory lock key omits `organizationId`/`facilityId`, causing unnecessary cross-tenant serialization/timing coupling (`db-locks.ts:130-142`). |
| **E-L12** | B-24/25/26 | `saveConsultation` `FOR SHARE` vs `recordPatientAllergy` `FOR SHARE` narrow phantom window; `acceptWaitlistOffer` omits `offerTokenHash` check & uses JS clock; `matchOrCreatePatient` skips NFKC collapse on stored `fullName`; `WaitingRoomDisplay` React key collision; `Patient360Panel` lacks allergy resolve UI & weight/height inputs; `priorMeds` capped at 100 rows/30d; CI omits feature-branch triggers, secret scanning, SAST, dev-dep audit & skips `pg-staging` without secrets; stale text in `CLINICAL_HAZARD_REGISTER.md` lines 10, 14, 15. |

---

## 4. Missing Evidence / Unverified Assumptions (NOT Confirmed Code Bugs)

1. **Production/staging runtime environment values:** `NODE_ENV=production`, `COOKIE_SECURE` (must NOT be `false`), `APP_ORIGIN` exact HTTPS origins, `AUTH_SECRET` entropy (`>=32` bytes), dedicated consistent `PHONE_HASH_SECRET`/`OTP_HASH_SECRET`, proxy IP headers (`VERCEL=1` / `TRUSTED_IP_HEADER`), `REQUIRE_ORIGIN_HEADER`, `DATABASE_URL` TLS verification, `CRON_SECRET`, and `SMS_DLT_*` / `WHATSAPP_*` secrets are unverified outside repo.
2. **Real carrier delivery & DLT registration:** Zero evidence of TRAI-DLT Principal Entity/Header/Templates, Meta WhatsApp Cloud API live webhook/schema testing, or real carrier `Idempotency-Key` deduplication.
3. **Production vs branch schema gap:** Neon `production` and `audit-staging` remain on **16** migrations (`VERIFICATION.md:15-16`), while `feat/himss-2-clinical-foundation` has **26** migrations (verified only on dev branch `himss2-dev`). No `v2` `AuditLog` rows currently survive on `himss2-dev` post-test cleanup (`v1=180, v2=0`).
4. **Offsite WORM audit archival, SIEM & incident response:** `scripts/export-audit-logs.ts` writes only to local disk; no S3 Object-Lock uploader, scheduled exporter, Ed25519 KMS/HSM custody, CERT-In 180-day SIEM sink, PagerDuty/alert routing, or OpenTelemetry tracing is evidenced.
5. **Current-schema Disaster Recovery drill:** No restore drill exists for the 26-migration multi-tenant Phase 17 schema (prior drills covered 6→8 and 12→16 migrations on free tier with 6h PITR). `DOWNTIME_PROCEDURE.md` remains `DRAFT — UNVALIDATED`.
6. **India data residency, DPDP Act 2023 & external VAPT:** Current Neon/Vercel regions (`us-east-1`/`iad1`) are outside India (`ap-south-1`). DPO appointment, DPAs, retention/erasure policy, external human penetration test, staff MFA (`STAFF_MFA` enum is unwired), and load/soak testing on Phase 17 RLS+OTP+queue locking remain unevidenced.
7. **Clinician, pharmacist, nursing & EN/HI linguistic sign-off:** Zero sign-offs exist on `CH-01`–`CH-07`, adult vitals cutoffs, allergy dictionary, or Hindi patient-access copy.
8. **`authz-matrix.test.ts` depth & CI coverage:** Tests mock `@/lib/auth` and `@/lib/prisma` (no object-level ownership, CSRF, or real RLS assertions), and `.github/workflows/ci.yml` only triggers on `main` / `release/**`, so `feat/himss-2-clinical-foundation` has no CI run on `3f4eb11`.
9. **Anon login failure visibility:** `hims_audit_reader` cannot read `NULL`-tenant `LOGIN_FAILED` rows (`6` observed on `himss2-dev`); security monitoring path is undefined.
10. **App/DB clock skew & client bundle inspection:** `OtpChal_expiry_after_created` compares app clock `expiresAt` against DB `CURRENT_TIMESTAMP`; no clock-skew monitoring or automated client-bundle secret check was run in this audit.

---

## 5. Verified Positive Controls & Accepted Trade-offs

- **No 60s session revocation cache:** `src/lib/auth.ts:93` uses React per-request `cache()`; every request checks `User.active`, `FacilityMembership.active`, `Organization.active`, `Facility.active`, `role`, and `sessionVersion` live via `load_session_user_context`.
- **Production stub exclusion:** `getVerificationProvider()` and `DevOnlyStubVerificationProvider.deliverOtp` both throw `503 OTP_PROVIDER_NOT_CONFIGURED` in `NODE_ENV=production`, `"000000"` static fallback is gone, and `demoCodeHint` is suppressed in production.
- **Zero runtime `hims.allow_audit_purge` calls:** Only offline CLI scripts (`reset-demo.ts`, `verify-audit-scale.ts`) set it; all 9 added ledger triggers block `UPDATE` unconditionally (even for owner).
- **Zero-PII public endpoints:** `getPublicFacilityDisplayBoard` and `getPublicTokenTrackerByCode` leak zero patient names/phones/diagnoses; `resolve_queue_token_by_code` checks expiry, revocation, and `Organization.active`.
- **RBAC/JWT/CSRF baseline:** `alg: "HS256"` pinned, `proxy.ts` covers all `/api/*`, `__Host-` + `HttpOnly` + `SameSite=Lax` + CSP nonce + `frame-ancestors 'none'`, password timing equalization via `DUMMY_PASSWORD_HASH`, `CRON_SECRET` timing-safe compare failing closed `503`.
- **Clinical merge/allergy primitives:** `mergeDuplicatePatients` prevents multi-hop chains via `sourceHasIncomingMerges`; `computeAllergyConflictDigest` binds `appointmentId`, prescriptions, and matched allergies/reactions; zero LLM/CDS endpoints (`CH-07`).
- **Live DB RLS & roles:** All `37` tenant tables enforce `ENABLE+FORCE ROW LEVEL SECURITY`; `hims_app` and `hims_audit_reader` lack `BYPASSRLS`/`SUPERUSER`/`CREATEDB`/`CREATEROLE`; `14` `SECURITY DEFINER` functions revoke `EXECUTE` from `PUBLIC` and `hims_audit_reader`.

---

## 6. Clinical Hazard Register Verification (`CH-01`–`CH-07`)

All 7 hazards in [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md) remain **`UNVALIDATED`** (sign-off table: `_Pending_`):
- **`CH-01`:** `UNVALIDATED` — **active Critical defect `E-C01`** requires immediate fix.
- **`CH-02`:** `UNVALIDATED` — replay-proof digest verified; false-negative gap documented in `E-M10`.
- **`CH-03`:** `UNVALIDATED` — doc line 14 still mentions Phase 17.2 ACL-only (now upgraded to triggers in 17.3-B; refresh doc).
- **`CH-04`:** `UNVALIDATED` — doc line 15 still cites `35` RLS tables (now `37` in 17.3-D; refresh doc).
- **`CH-05`:** `UNVALIDATED` — merge/unmerge gaps noted in `E-M12`/`E-M13`.
- **`CH-06`:** `UNVALIDATED` — UI wording *"UCUM Units"* lacks tenths-scale/adult-only disclosure (`E-M11`).
- **`CH-07`:** `UNVALIDATED` — confirmed zero LLM/CDS endpoints.

---

## 7. Prioritized Remediation Plan (Before Controlled Staging Pilot)

### Batch E1 — Immediate Safety, Auth & Integrity Blockers (Required before ANY staging pilot)
1. **`E-C01`** Fix `/consultations` form reset, `AbortController`/seq guard, error state + disabled Save, and persistent `PatientIdentityBanner`.
2. **`E-H01`** Add `public.user_has_other_org_membership(text)` grant block to `prisma/sql/privilege-separation.sql` and verify `db:privileges:apply` + `verify:privileges`.
3. **`E-H02`** Replace unsalted `hashOpaqueToken(canonicalPhone)` with `hashPhoneHmac(canonicalPhone)` in `AuditLog` (`SELF_SERVICE_DUPLICATE_FLAGGED`) and `Appointment.guestRefHash`.
4. **`E-H03`** Move `guest_cap` advisory lock into `issueTokenForSlotInTx`, preserve idempotent retry before OTP consumption, avoid burning OTP on `409` failures, and write consent only post-commit.
5. **`E-H04`** Fail-safe / startup-validate proxy IP config; prevent single global `"unknown"` guest lockout; add separate anon `LOGIN_FAILED` `AuditLog` cap.
6. **`E-H05` & `E-H12b`** Prevent `COMPLETE` from locking out uncharted consultations; prevent `callNextToken` / `START_CONSULT` from stranding active `CALLED`/`IN_CONSULTATION` tokens.
7. **`E-M07` & `E-M01` & `E-M12`** Verify `payload.ver === db.sessionVersion` in `/api/auth/logout`; unify lock order in `updatePatient` and `matchOrCreatePatient`; add `lockPatientForShare` to `createConsultationAmendment` and `processDischarge`.

### Batch E2 — Notifications, Waitlist, Consent, Ops & Hygiene (Required before live external SMS/WhatsApp or pilot)
1. **`E-H06`**, **`E-H07`**, **`E-H08`**, **`E-H09`**, **`E-H10`**, **`E-H11`**, **`E-H12a`**: Reserve waitlist offer capacity in `SlotInstance`; real channel/phone outbox for waitlist offers AND booking confirmations (no `void` fire-and-forget); add consent withdrawal API/UI + stop silent `smsConsent: false` overwrites; fix WhatsApp E.164/reconciliation routing + signed webhooks; schedule cron with `maxDuration`, logging & non-`200` on failure; add `attempts < maxAttempts` + `SKIP LOCKED` + retry-safe `reconcileExternalNotificationDeliveries`.
2. **`E-M02`–`E-M06`, `E-M08`–`E-M09`, `E-M15`–`E-M18`**: Global unique facility code (or `orgSlug` routes), strict Indian/E.164 phone validator, preserve per-row `hashVersion` + streaming audit export, `AND d."active" = true` in login/session RPCs, `FacilityMembership`-scoped `updateUser`, generic `createUser` conflict message, `OtpChallenge` purge job, persistent client `idempotencyKey`, sanitize error logs, update `.env.example`, enable Neon branch protection + automated snapshot schedule.
3. **`E-L01`–`E-L12`** + sync `CLINICAL_HAZARD_REGISTER.md` lines 10/14/15 + add CI triggers on `feat/**` or release-candidate PRs.

### Batch E3 — External & Human Release Gates (Outside Code)
1. Live TRAI-DLT SMS & Meta WhatsApp Business delivery + webhook reconciliation tests using registered templates.
2. Current-schema (26-migration) Neon restore/PITR drill + offsite WORM audit archival + CERT-In 180-day SIEM sink + uptime alerting.
3. External human penetration test (VAPT) + load/soak test on multi-tenant RLS + OTP + queue locks.
4. Practicing clinician / nurse / pharmacist sign-off on `CH-01`–`CH-07`, expanded drug-allergy/pediatric-vitals strategy (`E-M10`/`E-M11`), and native EN/HI translation review.
5. Legal/DPDP Act 2023 governance & India data-residency (`ap-south-1`) migration plan before onboarding any real patient PHI.

---

## 8. Batch E1 Independent Re-Verification Log (`7e977cd` → E1.1)

**Overall Release Verdict:** **`FAIL`** (Batch E2, Batch E3 external security/carrier/DR gates, and clinician sign-off on all `7` `UNVALIDATED` hazards remain open).

| Finding | Re-Review Verdict at `7e977cd` | E1.1 Closure Action & Evidence |
|---|---|---|
| **`E-C01`** | `NEW_REGRESSION` / `PARTIAL` (`a.allergen` instead of `a.substance`; `listPatientAllergies` omitted merged sources; switching not disabled while saving; no Retry) | Fixed `a.allergen` → `a.substance` (`consultations/page.tsx`), included `mergedIntoPatientId` sources in `listPatientAllergies` (`clinical-safety-service.ts`), disabled switching while saving, added `Retry` button, added unit + PG regression (`batch-e1-regressions` `4/4`). |
| **`E-H01`** | `VERIFIED_FIXED` (Reviewer A) | Confirmed live via `npm run db:privileges:apply` + `npm run verify:privileges` (`12 SECURITY DEFINER helpers`). |
| **`E-H02`** | `VERIFIED_FIXED` (Reviewers A & B) | Keyed domain-separated HMACs (`otp_phone`, `guest_ref`, `audit_dup_phone`) verified by unit + PG tests. |
| **`E-H03`** | `PARTIAL` (`RemoteBookingFlow` silent `smsConsent: false` & fresh `idempotencyKey`; missing `!result.replayed` SMS guard; `Patient -> SlotInstance` lock inversion; partial replay payload check) | Fixed `idemKeyRef` reuse & omit unchecked `smsConsent` (`RemoteBookingFlow.tsx`), added `!result.replayed` guard, locked `SlotInstance` before `matchOrCreatePatientInTx`, added `canonicalName` check on replay (`patient-access-service.ts`). *(Note: full consent opt-out API/UI & durable outbox remain Batch E2.)* |
| **`E-H04`** | `VERIFIED_FIXED` (Reviewer A) | Production fails closed `503 PROXY_IP_NOT_CONFIGURED`; `ipKey` always included. |
| **`E-H12b`** | `VERIFIED_FIXED` (Reviewer B; minor wording note on `IN_CONSULTATION`) | Updated `ACTIVE_TOKEN_EXISTS` message to omit `"no-show"` for `IN_CONSULTATION` tokens. *(Note: `E-H05` `COMPLETE` guard remains Batch E2.)* |
| **`E-M01`** | `VERIFIED_FIXED` (Reviewer A) | Lock order aligned (`patient_identity` → `Patient FOR UPDATE`). |
| **`E-M07`** | `VERIFIED_FIXED` (Reviewer A) | `logout` scoped to `where: { id, sessionVersion: payload.ver ?? 1 }`. |
| **`E-M12`** | `PARTIAL` (missing `E-M12` PG test + 3-way guest lock inversion) | Fixed guest `SlotInstance` lock order and added merged-allergy + `createConsultationAmendment` / `unmergePatientRecord` PG barrier test (`batch-e1-regressions.pg.test.ts` `4/4`). *(Note: `processDischarge + unmerge` PG barrier test and retry on `409 PATIENT_MERGED` remain follow-up polish.)* |

---

## 9. Batch E2, E2.1 & E2.2 Reconciliation Log (`eda10eb` → `d2c8c41` → `accc152` → `87447bc`)

**Overall Release Verdict:** **`FAIL`** (Batch E3 external VAPT, live TRAI-DLT/WhatsApp carrier verification, current-schema DR/PITR automation, Neon `production` branch protection/snapshots, India data residency, and practicing clinician sign-off on all `7` `UNVALIDATED` hazards remain mandatory separate gates).

**Commits (local, unpushed on `feat/himss-2-clinical-foundation`):**
- **`d2c8c41` (Batch E2):** `27 files changed, +1712 / -124` (Migration #27 + rollback, `GET/POST /api/notifications/consent`, outbox/adapter/cron/hygiene fixes).
- **`accc152` (Batch E2.1):** `18 files changed, +574 / -106` (zero migration; closed dual-reviewer gaps on deadlines, partial provider config, `GET ?patientId=`, capacity shrink, `verifiedWaitlistOfferAcceptance`, `common.phoneSchema`, `purge-expired-otps.ts` RLS/batching, and test assertions).
- **`8c4aee8` (Docs):** Doc-only sync of Section 9 and `docs/VERIFICATION.md` Section 18.
- **`87447bc` (Batch E2.2):** `6 files changed, +229 / -12` (zero migration; closed `E-H09` via `NOTIFICATION_CONSENT_SOURCES` allowlist enum at route + service boundaries, `canonicalIndianMobileSchema` `/^[6-9]\d{9}$/` on `POST /api/notifications/consent`, unit + HTTP API + PG service-boundary regression coverage). **Application code freeze checkpoint for Batch E3 evidence packaging.**

**Independent Read-Only Audit Trail:** Dual fresh reviewers (`7d9d166b` and `e493c4d8`) audited `eda10eb..d2c8c41`, a fresh re-verifier (`c8a6ef92`) audited `d2c8c41..accc152`, and a fresh re-verifier (`ba4c598a`) audited `8c4aee8..87447bc` (**zero new regressions introduced**).

| Finding | Final Independent Verdict | Key Evidence (`d2c8c41` / `accc152`, `himss2-dev`) |
|---|---|---|
| **`E-H05`** | **`VERIFIED_FIXED`** | `queue-service.ts:1230-1254` (`409 CONSULTATION_REQUIRED`, tenant/patient/doctor-scoped `findFirst`, `ADMIN` >=10-char audited override); PG test blocks doctor spoofed reason (`batch-e2-regressions.pg.test.ts:233-239`) |
| **`E-H06`** | **`VERIFIED_FIXED`** | `queue-policy.ts`, `queue-service.ts:99-100,237` (`verifiedWaitlistOfferAcceptance` replaces `excludeWaitlistEntryId`), `scheduling-service.ts:812-826` (`409 CAPACITY_BELOW_COMMITTED`), `patient-access-service.ts:342-372` (single `groupBy` subtracts active holds). *Deferred pre-existing:* `selectQuotaBucket` mismatch for `NEW` waitlist acceptors claiming `REMOTE`/`FOLLOW_UP` vacancies before `releaseAt` |
| **`E-H07`** | **`VERIFIED_FIXED`** | `waitlist-service.ts:225-279,422-472,505-511` (consented `SMS`→`WHATSAPP`→`IN_APP`, in-memory phone resolution, sanitized `DISPATCH_<Name>[:<code>]` error text, `dispatchIdempotentWaitlistNotification` blocks `SMS`/`WHATSAPP`) |
| **`E-H08`** | **`VERIFIED_FIXED`** | `patient-access-service.ts:680-722` (in-tx `PENDING` `NotificationDelivery` outbox for SMS/WhatsApp guarded by `!issued.replayed`, zero fire-and-forget); PG test covers SMS+WA & replay (`batch-e2-regressions` `4/4`). *Operational caveat:* no `vercel.json`/inline dispatch, so confirmation latency equals external cron cadence |
| **`E-H09`** | **`VERIFIED_FIXED`** | `src/validators/patient-access.ts:18-37`, `src/app/api/notifications/consent/route.ts:14-59`, `src/services/notification-consent-service.ts:26,147-166`, `tests/integration/notifications-consent-route.test.ts` (`4/4`), `tests/unit/batch-e2-regressions.test.ts` (`6/6`), `tests/pg/batch-e2-regressions.pg.test.ts` (`4/4`). `NOTIFICATION_CONSENT_SOURCES` 9-value allowlist enum enforced at route + service boundaries; `POST` `phone` strictly `/^[6-9]\d{9}$/` (no trim/NFKC/formatting; public guest/kiosk schemas untouched); `GET ?patientId=` only; `patients:write` authz (`103`-handler matrix). *Low/Info notes:* Zod v4 `.strict()` echoes unrecognized key *names*; TS param still `string` (runtime validated); `consentSource` polarity vs `optedIn` not cross-checked; no DB `CHECK` constraint (zero-migration E2.2) |
| **`E-L05`** | **`VERIFIED_FIXED`** | HMAC-audited `NOTIFICATION_CONSENT_OPTED_IN`/`OUT` (`audit_consent_phone`, zero raw phone PII); `103`-handler `authz-matrix.test.ts` |
| **`E-H10` / `E-L10`** | **`VERIFIED_FIXED`** | `notification-provider.ts` & `verification-provider.ts` (`https://`, embedded-credential rejection, `WHATSAPP_PHONE_NUMBER_ID` numeric regex, omit Meta `Idempotency-Key`, sanitized reconcile error codes, `normalizeCanonicalPhone`-backed E.164 bounds, 11-var partial-config detection). *Explicit caveat:* when all 11 SMS/WA vars are unset in prod, `getNotificationProvider()` still returns `DemoNoOpNotificationProvider` (unlike `getVerificationProvider()` throwing `503`) |
| **`E-H11`** | **`VERIFIED_FIXED`** | `cron/waitlist-expire/route.ts` (`maxDuration = 60`, HTTP `503`/`207`, structured non-PII `[WAITLIST_CRON_FACILITY_FAILED]`); `40_000ms` `deadlineAt` threaded across sweep, retry & reconcile returning `deadlineExceeded`. *Low edge case:* hitting deadline in final-facility reconcile omits `deadlineExceeded = true` |
| **`E-H12a`** | **`VERIFIED_FIXED`** | `waitlist-service.ts` (dead-letter exhausted stale `PENDING`, `attempts < maxAttempts`, attempt-scoped retry key, `f."organizationId" = nd."organizationId"`, `attempts: claimed.nextAttempts` finalize guard, `status: "SENT"` reconcile guards, `reconciledAt`/`externalMessageId` clearing verified in PG) |
| **`E-M03`** | **`VERIFIED_FIXED`** | `patient-identity.ts` (`00910`/`0910`/`9100`/`0091`/`091`/`910`/`91`/leading `0+`), NFKC-before-regex in `patient-access.ts` & `common.ts` (`"-------"` rejected) |
| **`E-M05`, `E-L01`, `E-L07`** | **`VERIFIED_FIXED`** | Migration #27 + rollback drilled (`AND d."active" = true`, `f."organizationId" = kd."organizationId"`, `prevent_audit_log_mutation` pinned `search_path = public, pg_temp`) |
| **`E-M09`** | **`VERIFIED_FIXED`** | `scripts/purge-expired-otps.ts` (dry-run default, requires `MIGRATION_DATABASE_URL`, strict `--days`, `rolsuper`/`rolbypassrls` + tenant-scoped fallback, `LIMIT 1000` CTE batches; dry-run output `0` rows eligible on `himss2-dev`) |
| **`E-M16` / `E-M17`** | **`VERIFIED_FIXED`** | Sanitized `[API_ERROR]` with `errCode` regex `/^[A-Z0-9_.-]{1,40}$/i`; `.env.example` labels unused/reserved vars cleanly |
| **`CLINICAL_HAZARD_REGISTER.md`** | **`VERIFIED_FIXED`** | Lists `batch-e2-regressions.pg.test.ts` on `CH-03`/`CH-04`; all `7` hazards (`CH-01`–`CH-07`) remain **`UNVALIDATED`** |
| **Remaining Non-E2 Medium Items** | Deferred / Batch E3 | `E-M02` (global unique facility code / `orgSlug`), `E-M04` (streaming audit export & per-row `hashVersion`), `E-M06` (`updateUser` membership role checks), `E-M08` (generic `createUser` conflict), `E-M10` (expanded drug-class DB), `E-M11` (pediatric vitals / UCUM labels), `E-M13` (`getPatientProfile` `CANCELLED` / 360 blind spot), `E-M14` (hospital SOP RBAC confirmation), `E-M18` (Neon `production` branch protection + automated snapshot schedule) |

---

## 10. Batch E3-A / E3-A.1 / E3-A.1.1 Reconciliation Log (`8c8e719` → `6bd94aa` → `6e11ec6`)

**Overall Release Verdict:** **`FAIL`** (Batch E3-B, external VAPT, live TRAI-DLT/WhatsApp carrier verification, current-schema DR/PITR automation, Neon `production` branch protection/snapshots, India data residency, and practicing clinician sign-off on all `7` `UNVALIDATED` hazards remain mandatory separate gates).

**Architectural Decisions Locked via E3-A Loopback PG 18.6 Validation (`87447bc`):**
- **Audit-chain mutex (`AuditChainState FOR UPDATE`):** **Retain global serialization.** On isolated loopback PG 18.6 (`27` migrations, `37` forced-RLS tables, `hims_app`), sustained `5s` waves achieved **`1,922.09 TPS`** (`50` concurrent, `p99=126.02ms`) and **`1,771.46 TPS`** (`150` concurrent, `p99=267.65ms`) with `0` pool timeouts; full HTTP `scripts/perf-lab.ts` (`17,730` mixed reqs) recorded **`291.58 RPS` / `p99=338.59ms`** at `50` VUs (`+27.9%` vs historical `2026-12-17` `264.64ms` 9-migration pre-RLS/pre-Audit-v2 baseline; non-equivalent workload) and **`0% 5xx`, `0` deadlocks** through `150` VUs. Revisit per-org partitioning only if prod telemetry exceeds `Lock:tuple` wait `p99 > 50ms` or `>200` audit-mutating RPS.
- **Billing `INT4` paise ceiling (`₹2.15 Cr`):** **Retain `INT4`.** SQL `CHECK`s do not compute GST; `calculateBillTotals` rejects `3 × ₹1 Cr` and `2 × ₹1 Cr @ 18% GST` cleanly with `422 BILL_TOTAL_OVERFLOW`.

**Commits (local, unpushed on `feat/himss-2-clinical-foundation`):**
- **`6bd94aa` (Batch E3-A.1):** `11 files changed, +878 / -71` (zero migrations; centralized `X-Expected-Facility-Id` check in `src/proxy.ts`, `AppShell.tsx` `window.fetch` wrapper + `BroadcastChannel` UX banner, `switch-facility` `sessionVersion` + live membership check, `NEXT_PUBLIC_ENABLE_DEMO_LOGIN === "true"` UI + prod server gate, removed untracked `AGENTS.md`, unit suite `e3a1-isolation-demo.test.ts` + 5 PG tests in `e3a1-invariants.pg.test.ts`).
- **`6e11ec6` (Batch E3-A.1.1):** `6 files changed, +102 / -23` (zero migrations; closed independent re-review follow-ups on `6bd94aa`).

**Independent Read-Only Audit Trail:** Fresh reviewer `856c23a0` audited `8c8e719..6bd94aa`, and fresh re-verifier `2a78ae89` audited `6bd94aa..6e11ec6` (**zero new regressions, zero scope creep, recommend CLOSE E3-A.1**).

| Gate / Item | Final Independent Verdict | Key Evidence (`6bd94aa` / `6e11ec6`, `himss2-dev`) |
|---|---|---|
| **Server `X-Expected-Facility-Id` (`src/proxy.ts`)** | **`PARTIAL` (missing-header note)** | `src/proxy.ts:24-38,187-214`: returns `409 FACILITY_CONTEXT_CHANGED` (`no-store` + CSP) on mismatch or whitespace across `POST`/`PUT`/`PATCH`/`DELETE` incl. nested payment/refund/discharge/allergy routes; never used as authn/authz. *Documented design note:* requests omitting `X-Expected-Facility-Id` (direct API calls or pre-effect child `useEffect` mount mutations) pass through. |
| **Client `AppShell.tsx` fetch wrapper & `BroadcastChannel`** | **`VERIFIED_FIXED` (UX notes)** | `src/components/AppShell.tsx:121-156,208-219`: `window.fetch` attaches `X-Expected-Facility-Id` to same-origin mutating `/api/*` calls; `senderTabId` suppresses self-tab banner flash. `BroadcastChannel` is strictly UX notification (never authz). *Note:* child-before-parent React `useEffect` mount race remains documented. |
| **`switch-facility` (`E-L02` + live re-checks)** | **`VERIFIED_FIXED`** | `src/app/api/auth/switch-facility/route.ts:36-149`: inside `withTenantTransaction`, checks `user.active`, `sessionVersion === callerVer` (`401`), `Facility.active` + `Organization.active`, `FacilityMembership.active` (`403`), and `Doctor.active` (only when `role === "DOCTOR"`); nulls `doctorId` on both `user` and `facility` otherwise. RLS policies aligned. |
| **Demo Login Gate (`#40`)** | **`VERIFIED_FIXED`** | `login/page.tsx`, `LoginForm.tsx` (zero hardcoded passwords), `api/auth/login/route.ts` (dynamic `process.env[demoFlagKey]` lookup avoids Turbopack/webpack inlining; blocks `@hims.demo` & `.hims.demo` in prod with dummy bcrypt + `LOGIN_FAILED_DISABLED` audit unless opted in). `ci.yml` sets flag solely on `browser-verify` `next start`, never `release`. |
| **Five Real PG Tests (`tests/pg/e3a1-invariants.pg.test.ts`)** | **`VERIFIED_FIXED`** | `5/5` passed (`50.12s`) on `himss2-dev` direct; `beforeAll` verifies singleton `prisma` is `hims_app` with `rolbypassrls === false` (throwing otherwise); exact `id` cleanup + `appPrisma?.$disconnect()`. *CI backlog:* wire `PG_APP_TEST_DATABASE_URL` + `hims_app` `DATABASE_URL` in `.github/workflows/ci.yml` `pg-verify`. |
| **Impacted PG Suites & Post-Run Invariants** | **`PASS`** | `e3a1-invariants` `5/5`, `tenant-rls` `8/8`, `privilege-separation` `6/6`, `phase17-3b-audit-v2` `3/3`, `payment-idempotency` `8/8` (`30/30` total); `INVARIANTS OK` (`11` beds/admissions, `40` bills, `223` `AuditLog` hashes `v1=180, v2=43, hwm=1790`, `11` `COMPLETE` `AuditExport`s, `37` forced-RLS tables, `13` triggers); `AUDIT EXPORTS RECONCILED OK: 11`. |

---

## 11. Batch E3-B / E3-B.1 Reconciliation Log (`cee54e2` → `cf8cea7` → `4a9d1b4`)

**Overall Release Verdict:** **`FAIL`** (external VAPT, live TRAI-DLT/WhatsApp carrier delivery verification, current-schema 27-migration DR/PITR restore drill, Neon `production` branch protection & automated snapshot schedule `E-M18`, India `ap-south-1` data residency + DPDP Act 2023 compliance, practicing clinician sign-off on all `7` `UNVALIDATED` hazards, and deferred Medium items `E-M02`, `E-M04`, `E-M06`, `E-M08`, `E-M10`, `E-M11`, `E-M13`, `E-M14` remain open).

**Commits (local, unpushed on `feat/himss-2-clinical-foundation`, zero schema migrations):**
- **`cf8cea7` (Batch E3-B):** `20 files changed, +797 / -31` (`#15` `sweepStaleCalledTokens`, `#16` waitlist offer hardening, `#24` immutable payment replay receipt + `replaySemantics`, `#30` `?lang=hi` SSR wiring & Playwright responsive sweep, `#36` `12/12` sequential rollback SQL drill).
- **`4a9d1b4` (Batch E3-B.1):** `10 files changed, +397 / -71` (closed all 5 independent read-only review findings from `d612e6e5` on `cf8cea7`).

**Independent Read-Only Audit Trail:** Fresh reviewer `d612e6e5` audited `cee54e2..cf8cea7` (`CONDITIONAL_PASS`, catching HIGH `#15` non-UTC comparison, 2× MEDIUM `#16` race & malformed JSON swallow, 2× MEDIUM `#36` rollback script defects, and LOW `#30` polling/filter items), then re-verified `cf8cea7..4a9d1b4`: **`CLOSE_E3B`** — all 5 items **`VERIFIED_FIXED`**, zero new regressions.

| Gate / Item | Final Independent Verdict | Key Evidence (`cf8cea7` / `4a9d1b4`) |
|---|---|---|
| **`#15` Auto-hold unattended `CALLED` tokens (`queue-service.ts`)** | **`VERIFIED_FIXED`** | Canonical lock order `QueueSession -> Appointment -> QueueToken`; `(CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - make_interval(...)` in both predicates (immune to non-UTC PG sessions; tested under `SET LOCAL TimeZone = 'Asia/Kolkata'`); `ON_HOLD` (never `NO_SHOW`); `Number.isFinite` guards; SQL `seenIds` exclusion; structured `[CALLED_AUTO_HOLD_SKIPPED]` warning logs. |
| **`#16` Waitlist offer hardening (`waitlist-service.ts`, `accept/route.ts`, `api-response.ts`)** | **`VERIFIED_FIXED`** | DB UTC clock (`db_now` / `AT TIME ZONE 'UTC'`); per-`(org, fac, patient, dept, date)` `pg_advisory_xact_lock` + loop re-check (concurrent `Promise.all` yields exactly `1` winner in PG); `timingSafeEqual` `offerCode` check rejecting explicit `""`/whitespace (`403 INVALID_OFFER_TOKEN`); `offerTokenHash: null` cleared on all exit paths; `readJsonBody(..., true)` returns `{}` only on empty body (`400 INVALID_JSON` / `413` preserved). |
| **`#24` Immutable payment replay (`billing-service.ts`, `payments/refunds` routes)** | **`VERIFIED_FIXED`** | All 5 return paths return `{ replayed, payment, bill, replaySemantics: "IMMUTABLE_PAYMENT_LIVE_BILL" }`; PG test verifies original `100_000` `PAYMENT` receipt persists alongside live `70_000` bill state after intervening refund. |
| **`#30` Hindi (`?lang=hi`) SSR & responsive E2E (`verify_hindi_responsive.py`)** | **`VERIFIED_FIXED`** | `LiveTokenTracker.tsx` stops polling on terminal `404`; `verify_hindi_responsive.py` checks Devanagari, zero overflow, zero unexpected console/page/HTTP errors, narrowed `INVALID-DEMO-CODE-CHECK` 404 filter, and explicit `securitypolicyviolation` listener: **`12/12`** passed (`375×812`, `768×1024`, `1280×800` × 4 pages) on local PG 18.6 under `hims_app`. |
| **`#36` Sequential 12-script rollback drill (`prisma/sql/rollback-*.sql`)** | **`VERIFIED_FIXED`** | **`12/12`** passed (`ON_ERROR_STOP=1`) in reverse order on disposable local PG 18.6 (`27` migrations + `privilege-separation.sql`). `rollback-privilege-separation.sql` removes `PUBLIC` usage, excludes `_prisma_migrations` and `AuditChainState` from `hims_app`, and restricts `hims_audit_reader` strictly to `AuditLog`/`AuditExport`. `rollback-phase17-2-audit-remediation.sql` restores all 4 pre-17.2 functions and revokes `list_active_facility_contexts()` from `hims_app`. |
| **Static, Unit, Build, PG & Post-Run Invariants** | **`PASS`** | `typecheck`, `lint`, `build:webpack` exit `0`; Vitest **`42/42` files, `201/201` tests**; `himss2-dev` PG (`hims_app`): `phase17-3a-transactions` `2/2`, `batch-e2-regressions` `4/4`, `batch-e3b` `3/3` (re-verified on `4a9d1b4`); owner `payment-idempotency` `8/8` (`[POOL-PEAK] max=10`); **`INVARIANTS OK`** (`11` beds/admissions, `40` bills, `223` `AuditLog` hashes `v1=180, v2=43, hwm=1875`, `11` `COMPLETE` `AuditExport`s, `37` forced-RLS tables, `13` triggers); **`AUDIT EXPORTS RECONCILED OK: 11`**. |

**Non-Blocking Backlog Notes (from `d612e6e5`):** `pg_try_advisory_xact_lock` option to skip theoretical cross-patient `40P01` in `offerWaitlistVacancy`; exclude `AuditLog_seq_seq` `UPDATE` grant in break-glass `rollback-privilege-separation.sql`; regex/length-bound `errCode` in `[CALLED_AUTO_HOLD_SKIPPED]`; pass a seeded `TRACKER_CODE` in CI to cover populated Hindi tracker layout; add `QueueToken` partial index `(organizationId, facilityId, calledAt) WHERE status = 'CALLED'` and `WaitlistEntry` partial index if queues/waitlists grow; omit `requestHash` from top-level `payment` replay projection; wire `PG_APP_TEST_DATABASE_URL` in `ci.yml` `pg-verify`.

---

## 12. Batch E3-C / E3-C.1 Reconciliation Log (`4593963` → `2c7ea29` → `7f390b1`)

**Overall Release Verdict:** **`FAIL`** (external VAPT, live TRAI-DLT/WhatsApp carrier delivery verification, current-schema 27-migration DR/PITR restore drill, Neon `production` branch protection & automated snapshot schedule `E-M18`, India `ap-south-1` data residency + DPDP Act 2023 compliance, practicing clinician sign-off on all `7/7` `UNVALIDATED` hazards, and remaining backlog items `E-M02`, `E-M04`, `E-M08`, `E-M10`, `E-M11`, `E-M14`, same-org multi-facility scoping, and hardcoded `2026-12-22..29` dates in 10 sibling PG tests remain open).

**Commits (local, unpushed on `feat/himss-2-clinical-foundation`, zero schema migrations):**
- **`2c7ea29` (Batch E3-C):** `10 files changed, +324 / -64` (`E-M06` facility-scoped `updateUser`, `E-M13` care-relation alignment, `.github/workflows/ci.yml` `pg-verify` split & `browser-verify` proxy-IP + Hindi E2E parity, `phase17-3b` fresh-DB determinism, `slice-b` relative timestamps, E3-B backlog `errCode` regex & `AuditLog_seq_seq` break-glass revocation).
- **`7f390b1` (Batch E3-C.1):** `5 files changed, +166 / -50` (closed all findings from independent read-only review `1995466f` on `2c7ea29`).

**Independent Read-Only Audit Trail:** Fresh reviewer `1995466f` audited `4593963..2c7ea29` (`CONDITIONAL_PASS`, catching HIGH `E-M06` missing `FacilityMembership` `FOR UPDATE` lock & stale `targetFm`, MEDIUM false-positive global last-`ADMIN` block on multi-org users, and LOW `listPatients` `CANCELLED` gap), then re-verified `2c7ea29..7f390b1`: **`CLOSE_E3C`** — all items **`VERIFIED_FIXED`**, zero new regressions.

| Gate / Item | Final Independent Verdict | Key Evidence (`2c7ea29` / `7f390b1`) |
|---|---|---|
| **`E-M06` Facility-scoped `updateUser` (`db-locks.ts`, `user-service.ts`)** | **`VERIFIED_FIXED`** | Requires active-facility `FacilityMembership` (`404`); locks `User` (`id ASC`) → `FacilityMembership` (`id ASC`, `lockActiveFacilityAdminsForUpdate`) and refreshes both inside the lock; counts `fmAdmins` joined with `user: { active: true }` BEFORE `user_has_other_org_membership` (preventing `42501` in admin-vs-admin races and preventing stale `FM.active` from masking deactivated `User.active=false` admins); moves global `tx.user.count` strictly below multi-org early return; preserves global `User.name` with `ignoredGlobalNameChange: true` audit; returns `FacilityMembership` `role`/`active`; includes `effectiveRole` in `shouldRevokeSessions`. Real PG `phase17-3c` test #4 proves mutual demotion of last two non-global-`ADMIN` facility `ADMIN`s yields `1` win / `1` `422 CANNOT_REMOVE_LAST_ADMIN`. |
| **`E-M13` Clinical care-relation fixes (`patient-service.ts`, `clinical-safety-service.ts`)** | **`VERIFIED_FIXED`** | `listPatients` and `getPatientProfile` (`DOCTOR`) exclude `CANCELLED` appointments from care-relation checks (retaining `consultations`/`admissions` OR paths); `assertDoctorPatientCareRelationship` includes `OR: [{ id: patientId }, { mergedIntoPatientId: patientId }]` scoped to `(org, fac)`. `getPatient360View` intentionally preserves `doctorFilter` on consults/meds while sharing `vitals`/`allergies`. |
| **CI Parity & Test Determinism (`.github/workflows/ci.yml`, `verify_browser_e2e.py`, `phase17-3b`, `slice-b`)** | **`VERIFIED_FIXED`** | `pg-verify` adds `PG_APP_TEST_DATABASE_URL`, `PG_AUDIT_READER_TEST_DATABASE_URL`, `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`, and splits Pass 1/2 so `e3a1-invariants` & `batch-e3b` execute under `hims_app`; `browser-verify` sets `APP_ORIGIN`, `TRUSTED_IP_HEADER=x-real-ip`, `BROWSER_E2E_CLIENT_IP=127.0.0.1` (default empty in `verify_browser_e2e.py`) and runs `verify_hindi_responsive.py`; `phase17-3b` test `2b` deterministically asserts non-tail deletion rejection on fresh CI DBs; `slice-b` replaces expired `2026-12-21` slots with relative `Date.now() + 2h` timestamps. |
| **E3-B Backlog (`queue-service.ts`, `rollback-privilege-separation.sql`)** | **`VERIFIED_FIXED`** | `[CALLED_AUTO_HOLD_SKIPPED]` bounds `errCode` via `/^[A-Z0-9_.-]{1,40}$/i`; break-glass `rollback-privilege-separation.sql` revokes `UPDATE` and grants `USAGE, SELECT` only on `AuditLog_seq_seq` (`f\|t\|f\|f` live verified). |
| **Full Local PG 18.6 CI-Parity Rehearsal (`task-12672`, `timezone=UTC`)** | **`PASS`** | Static/unit/build: `typecheck`, `lint`, `build:webpack` exit `0`, Vitest **`43/43` files / `207/207` tests** (`2.79s`). Clean PG 18.6 (`2m6s`): `27/27` migrations; **`21/21` owner PG suites (`102/102`) + `2/2` `hims_app`-only suites (`8/8`) = `23/23` real PG suites / `110/110` tests**; `verify_browser_e2e.py` PASS (`UHID=HIMS-2026-00072`); `verify_hindi_responsive.py` **`12/12`**; post-browser `INVARIANTS OK` (`41` v2 hashes, `hwm=329`, `37` forced-RLS tables, `13` triggers) & `PRIVILEGES OK` (`38` tables, `12` helpers); rollback check **`f\|t\|f\|f`**. |

**Remaining Tracked Notes / Open Boundaries:**
- **Production PostgreSQL UTC requirement:** Local Windows `initdb` defaulting to `Asia/Calcutta` (`+05:30`) triggered `QueueTok_expiry_after_created` (`23514`) and `postMergeActivityCount = 0` — PostgreSQL instances (like Neon and GitHub Actions `postgres:18`) must run in `UTC`.
- **Hardcoded December 2026 dates in 10 sibling PG test files:** `slice-d` (`2026-12-22`), `batch-e1`, `batch-e2`, `batch-e3b`, `phase17-1`, `phase17-2`, `phase17-3a`, `phase17-3b`, `phase17-3c`, and `slice-e` should be migrated to relative `Date.now() + offset` timestamps in a future test-hygiene pass (`slice-b` fixed here; `slice-d` expires next).
- **Same-org multi-facility scoping (`E-M06` boundary):** `public.user_has_other_org_membership` isolates cross-org users; users spanning two facilities inside the *same* org remain globally updated on `User`.
- **`E-M08` API contract retained:** `409 EMAIL_EXISTS` intentionally preserved (asserted by `security-routes.test.ts:700` and `e1-remediation.pg.test.ts:741`).
- **Pre-existing CI/test notes (`1995466f`):** `pg-staging` unsplit invocation (`ci.yml:182`), duplicate env lines on `pg-verify` Pass 1/2, `phase17-3b` test `2b` exported-row assertion skipped when `maxExported < 1`, `slice-b` midnight-IST `todayLocal` rollover note, and theoretical `40P01` AB/BA if two concurrent requests target the same non-global-`ADMIN` facility admin with `{ role: "ADMIN" }` vs `{ role: "DOCTOR" }`.

---

## 13. Batch E3-D / E3-D.1 Reconciliation Log (`b29d350` → `1d05601` → `34714fa`)

**Overall Release Verdict:** **`FAIL`** (external VAPT, live TRAI-DLT/WhatsApp carrier delivery verification, current-schema 27-migration DR/PITR restore drill, Neon `production` branch protection & automated snapshot schedule `E-M18`, India `ap-south-1` data residency + DPDP Act 2023 compliance, practicing clinician sign-off on all `7/7` `UNVALIDATED` hazards, and remaining code/product backlog `E-M02`, `E-M08` contract decision, `E-M10`, `E-M11`, `E-M14` remain open).

**Commits (local, unpushed on `feat/himss-2-clinical-foundation`, zero schema migrations):**
- **`1d05601` (Batch E3-D):** `17 files changed, +212 / -153` (`E-M04` removed duplicate `records` HTTP payload from `exportAuditLogsSnapshot` + `verify-audit-scale.ts` switched to `manifest.metadata.recordCount` + keyset-paginated/atomic `scripts/export-audit-logs.ts`; `clinical-safety-service.ts` `date_trunc('milliseconds', CURRENT_TIMESTAMP)` `mergedAt` flooring; `.github/workflows/ci.yml` `pg-verify` dedup & `pg-staging` wiring; `futureLocalDate`/`futureSlotWindow` IST-aligned helpers replacing all 10 expiring `2026-12-22..29` PG test files; cleaned unused `todayLocal` lint warning in `slice-d`).
- **`34714fa` (Batch E3-D.1):** `2 files changed, +52 / -14` (closed independent reviewer `e88705c6` follow-ups: `pg-staging` `AUTH_SECRET`/`DATABASE_URL` + pre-suite `PG_STAGING_APP_TEST_URL && PG_STAGING_AUDIT_READER_URL` guard; `scripts/export-audit-logs.ts` `lastDbSeq` checkpoint anchor + missing-ID fail-closed + `fsyncSync` + `closed` flag before `renameSync`).

**Independent Read-Only Audit Trail:** Fresh reviewer `e88705c6` audited `b29d350..1d05601` (`CONDITIONAL_PASS`, zero `CRITICAL`/`HIGH`; flagged `pg-staging` guard order, incremental CLI scan start, `fsyncSync`, and honest streaming-vs-buffering disclosure). Addressed in `34714fa` and verified live via `task-12822`.

| Gate / Item | Verdict | Key Evidence (`1d05601` / `34714fa`) |
|---|---|---|
| **`E-M04` Audit export payload & CLI (`dashboard-service.ts`, `verify-audit-scale.ts`, `export-audit-logs.ts`)** | **`PARTIAL` (HTTP payload + keyset/atomic fixed; CLI heap buffering noted)** | Zero remaining `.records` consumers of `exportAuditLogsSnapshot` across `src/`, `scripts/`, `tests/` (`audit-export-service.test.ts` asserts `"records" in snap === false`). CLI uses `LIMIT 2000` keyset pagination anchored at `lastDbSeq`, fails closed if `lastRecordId` is missing, and writes via `tmp -> fsyncSync -> closeSync -> renameSync`. *Honest note:* CLI still accumulates rows in memory prior to `buildAuditExportBundle` (true line-by-line disk streaming deferred), per-file rename is not multi-file atomic, and uniform `hashVersion` per export manifest is retained to satisfy `verifyAuditExportBundle`. |
| **`mergedAt` sub-ms rounding fix (`clinical-safety-service.ts:435`)** | **`VERIFIED_FIXED` (mixed-clock note)** | `date_trunc('milliseconds', CURRENT_TIMESTAMP)` prevents `TIMESTAMP(3)` rounding up past subsequent `PatientVital.recordedAt` writes (`phase17-1` `P0.3` green). *Documented edge cases:* transaction-start `CURRENT_TIMESTAMP` under lock contention and app-vs-DB `@updatedAt` skew. |
| **CI parity (`.github/workflows/ci.yml`)** | **`VERIFIED_FIXED`** | `pg-verify` reuses job-level env cleanly; `pg-staging` sets `AUTH_SECRET`/`DATABASE_URL` and checks `PG_STAGING_APP_TEST_URL && PG_STAGING_AUDIT_READER_URL` before running multi-role PG suites. |
| **Future-date PG test helpers (`pg-test-helper.ts` + 10 PG test files)** | **`VERIFIED_FIXED`** | **`0`** expiring `2026-12-22..29` slot dates remain in `tests/pg/` (only historical `2026-12-18` hash fixture in `increment2` and Monday `2026-12-21` template fixture in `slice-a`). *Minor note:* 5 files still invoke `futureLocalDate`/`futureSlotWindow` twice across module-load vs `beforeAll` (theoretical `00:00 IST` split). |
| **Verification Evidence (`task-12794`, `task-12798`, `task-12816`, `task-12822`)** | **`PASS`** | On `1d05601`: `typecheck`, `lint` (`0` errors / `0` warnings), `build:webpack` (`3.6s`), Vitest **`43/43` files / `207/207` tests** (`2.50s`); full local PG 18.6 CI-parity rehearsal (`1m49s`, `timezone=UTC`): `27/27` migrations, **`21/21` owner PG suites (`102/102`) + `2/2` `hims_app`-only suites (`8/8`) = `23/23` files / `110/110` tests**, `verify_browser_e2e.py` PASS (`UHID=HIMS-2026-00072`), `verify_hindi_responsive.py` **`12/12`**, `INVARIANTS OK` (`41` v2 hashes, `hwm=329`), `PRIVILEGES OK`, rollback **`f\|t\|f\|f`**. On `34714fa`: `typecheck`, `eslint scripts/export-audit-logs.ts`, `3/3` audit-export unit suites (`14/14`), and targeted local PG 18.6 `audit-export.pg.test.ts` **`1/1`** (`9.378s` under `hims_audit_reader`). |

---

## 14. Batch E3-E — Constant-Memory Streaming Exporter, `E-M11` Safety Disclosure & External Gate Packet (`253f195` → Batch E3-E)

**Overall Release Verdict:** **`FAIL`** *(Mandatory — all 6 external human/vendor/carrier/DR/residency/clinician gates in [BATCH_E3_RELEASE_GATE_PACKET.md](../operations/BATCH_E3_RELEASE_GATE_PACKET.md) remain open, and all `7/7` clinical hazards in [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md) remain **`UNVALIDATED`**.)*

**Scope (local, unpushed on `feat/himss-2-clinical-foundation`, zero schema migrations, `27` migrations unchanged):**
- **`E-M04` Exporter Streaming (`src/lib/audit-export.ts`, `scripts/export-audit-logs.ts`):** Exported `normalizeJsonValue` and `normalizeIsoTimestamp` and rewrote `scripts/export-audit-logs.ts` to stream keyset-paginated `LIMIT 2000` batches directly to `records.jsonl.tmp` (`writeAllSync` short-write loop + rolling SHA-256 `createHash("sha256")` + `fsyncSync` + `closeSync` + `renameSync`), storing only `first`/`last` summaries and `recordCount` in heap memory (`O(batch)`). Added `resolveSigningConfig()` fail-fast validation before opening files/scanning, `parsePriorDbSeq()` reading `metadata.nextExpectedDbSeq` (with legacy `lastDbSeq` fallback) plus direct PK `id` lookup when no seq hint is present (fail-closed `CHECKPOINT_MISSING_IN_DB`), `BigInt`-safe `dbSeq` serialization, and commit-order publishing (`records.jsonl` → `public-key.pem` → `manifest.json` last). *Honest remaining notes:* uniform `hashVersion` per export manifest, per-file rename atomicity (not cross-file POSIX transaction), single-batch PG test size (`< 2,000` rows in `audit-export.pg.test.ts`), and standalone `scripts/verify-audit-export.ts` reading `records.jsonl` into memory via `readFileSync`.
- **`E-M11` / `CH-06` Safety Disclosure (`src/lib/clinical-safety.ts`, `src/components/Patient360Panel.tsx`):** Updated `UCUM_VITALS_UNITS` to accurate 10× tenths units (`tempCelsiusTenths: "0.1 Cel"`, `heightCmTenths: "0.1 cm"`). Added `ageYears: number` to `Patient360Payload.patient` (already selected by `getPatient360View`), expanded vitals disclaimer to state adult-only unvalidated screening ranges with no pediatric/obstetric adjustment and tenths-to-standard display, and added an amber `role="alert"` pediatric banner when `data.patient.ageYears < 18`.
- **External Release Gate Packet ([BATCH_E3_RELEASE_GATE_PACKET.md](../operations/BATCH_E3_RELEASE_GATE_PACKET.md)):** Auditor/hospital-committee packet containing the `main` `06c03ca` → `feat/himss-2-clinical-foundation` delta (`27` migrations, `37` forced-RLS tables, `13` triggers, `103` HTTP handlers across `76` `route.ts` files), accepted boundaries, safe push + draft-PR CI runbook, all 6 external gate sign-off checklists (VAPT, TRAI-DLT/WhatsApp, 27-migration DR/PITR drill, Neon `production` protection & snapshots `E-M18`, India `ap-south-1` residency + DPDP Act 2023, practicing clinician sign-off on `CH-01`–`CH-07`), and production env-var + mandatory PostgreSQL `TimeZone = 'UTC'` checklist.
- **Tracking Docs Synced:** Updated `docs/task.md` and `docs/memory.md` (previously stale at Milestone 06 Stage C) and `docs/VERIFICATION.md` Section 18.

| Check | Result | Live Evidence (Batch E3-E) |
|---|---|---|
| **`E-M04` (`scripts/export-audit-logs.ts`)** | **`VERIFIED_FIXED`** *(exporter streaming; verifier RAM/uniform-version notes kept)* | `O(batch)` keyset disk streaming + rolling SHA-256 + `fsyncSync` + `manifest.json`-last commit ordering. |
| **`E-M11` (`clinical-safety.ts`, `Patient360Panel.tsx`)** | **`PARTIAL` (disclosure + tenths units fixed; pediatric/obstetric curves deferred)** | `0.1 Cel` / `0.1 cm` units + adult-only disclaimer + `<18y` `role="alert"` warning banner. |
| **Static, Unit & Build (`task-12895`, `58s`)** | **`PASS`** | `npm run typecheck`, `npm run lint` (`0` errors / `0` warnings), `npx vitest run` (**`43/43` files, `207/207` tests**, `2.95s`), `npm run build:webpack` (`5.5s` compile, `7.3s` TS, `25/25` pages). |
| **Local PG 18.6 Streaming Export Drill (`task-12896`, `50s`)** | **`PASS`** | `27/27` migrations + privilege separation + seed + `tests/pg/audit-export.pg.test.ts` **`1/1`** (`14.201s`: `hims_audit_reader` CLI streaming export, `nextExpectedDbSeq` incremental `--prev-manifest` chain, offline zero-DB `verify-audit-export.ts`, tamper exit `1`). |
| **Pending External Review** | **`OPEN`** | Push + draft-PR GitHub Actions run (`verify`, `pg-verify`, `browser-verify`, `audit:deps`) and all 6 external Batch E3 release gates remain pending human/vendor execution. |

**Independent Read-Only Audit Trail (`e60a936d`):** Audited uncommitted Batch E3-E (`CONDITIONAL_PASS`, `0` `CRITICAL`, `0` `HIGH`, `2` `MEDIUM`, `2` `LOW`, `5` `INFO`). All actionable items were immediately fixed and re-verified (`E3-E.1`): `createPrivateKey()` + `asymmetricKeyType === "ed25519"` validation and trimmed `>=16`-char HMAC secret check in `resolveSigningConfig()`; `renameSync(recordsTmpPath, recordsPath)` deferred until after `manifestSha256` & `signature` succeed; fail-closed `--prev-manifest` guards on hash-without-ID, empty non-genesis continuation (`export-audit-logs.ts` & `verify-audit-export.ts`), and invalid `lastSeq`; strict `--hash-version` (`1`|`2`) check; packet `Section 8` → `Section 6` fix; `.env.example` `AUDIT_EXPORT_HMAC_KEY` + `QUEUE_CALLED_HOLD_MINUTES` (`10`, `2..120`); and `CLINICAL_HAZARD_REGISTER.md` `CH-06` `0.1 Cel`/`0.1 cm` alignment. Fail-fast CLI checks passed (`task-12926`: whitespace HMAC rejected, `--hash-version 3` rejected, `typecheck` & `eslint` exit `0`).

**Pre-Push Full CI-Parity Gate (`93529e2`, `task-12994` + `task-12988` + `mysql2` fix):**
- **`typecheck`, `lint` (`0` errors / `0` warnings), Vitest:** **`43/43` files, `207/207` tests** (`4.04s`, `task-12994`).
- **Full Disposable PG 18.6 UTC CI-Parity Rehearsal (`task-12988`, `3m19s`, exit `0`):** `27/27` migrations; **`21/21` owner PG suites (`102/102`) + `2/2` `hims_app`-only PG suites (`8/8`) = `23/23` files / `110/110` tests**; `verify_browser_e2e.py` `PASS` (`UHID=HIMS-2026-00072`); `verify_hindi_responsive.py` **`12/12`**; post-browser `INVARIANTS OK` (`44` v2 hashes, `hwm=332`, `1` `COMPLETE` `AuditExport`, `37` forced-RLS tables, `13` triggers); `PRIVILEGES OK` (`38` tables, `12` helpers, `22` sequences); rollback **`f\|t\|f\|f`**.
- **Dependency Audit Fix (`GHSA-f763-mv98-7rv9`):** `npm run audit:deps` caught newly published high advisory `mysql2:GHSA-f763-mv98-7rv9` (`prisma@7.10.1` pinned `mysql2@3.24.4`). Added `"overrides": { "mysql2": "^3.27.0" }` in `package.json` (`package-lock.json` `+8/-19` lines, `prisma generate` clean) → **`AUDIT DEPS OK: critical=0, unallowlistedHigh=0, expiredAllowlist=0, allowlistedHigh=1`** (dev-only `effect`).
- **Corrected Remote/Prod Facts:** Live `git ls-remote` confirmed `origin/feat/himss-2-clinical-foundation` = `8c8e719` (`20` commits pushed prior; `14` commits `6bd94aa..93529e2` unpushed before pre-push). Live Neon SQL confirmed `production` (`br-snowy-mountain-avv99u0g`) is at **`16`** migrations (`11` new migrations `#17–#27`), `protected: false`, `schedule: []`. Live Vercel confirmed `main` auto-deploys to Production and `feat/*` deploys Preview. Packet updated accordingly.
