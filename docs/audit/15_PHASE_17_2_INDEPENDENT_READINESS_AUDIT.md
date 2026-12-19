# HIMSS 2.0 — Phase 17.2 Independent Security & Clinical-Pilot Readiness Audit

**Branch:** `feat/himss-2-clinical-foundation` (baseline audited: `440e2a0`)  
**Database:** Isolated Neon branch `himss2-dev` (`br-lucky-queen-avvzdh6e`, PostgreSQL `18.7`, synthetic data only)  
**Production / Immutable Refs:** `main` (`06c03ca`), tag `v0.1.0-rc.1` (`083dea5`), Vercel production, Neon `production`, `audit-staging`, and `pre-increment2-20261219` untouched.  
**Methodology:** Two fresh-context, read-only adversarial subagent audits (zero author context) — **Security & DB Auditor** (`SECURITY DEFINER`, `proxy.ts`, JWT/cookies, rate limiting, `patient-service`, `patient-access-service`) and **Clinical & Queue Auditor** (`clinical-safety.ts`, merge/unmerge, waitlist/cron/notifications, `audit-export`, `check-invariants`, `CLINICAL_HAZARD_REGISTER.md`) — followed by live PostgreSQL catalog inspection, dependency audit, additive migration #23 remediation, and real-PostgreSQL verification.

> **Release Verdict:** **NOT PRODUCTION-READY — `UNVALIDATED` FOR REAL PATIENT PHI.**  
> Phase 17.2 uncovered and fixed several genuine CRITICAL/HIGH defects and verified them on `himss2-dev`, but real-world clinical pilot requires closing the remaining external/architectural gates listed in Section 4 (including an **external** human security review, signed **clinician hazard validation**, real **TRAI-DLT SMS/WhatsApp + OTP challenge storage**, and **staging pilot simulation**).

---

## 1. Live Database Catalog & Dependency Audit (`himss2-dev`)
- **`ENABLE` + `FORCE ROW LEVEL SECURITY`:** **`35`** tables forced. Remaining `3` non-RLS tables: `AuditChainState` (singleton trigger state, zero grants to `hims_app`), `LoginAttempt` (pre-auth throttle buckets), `_prisma_migrations` (owner-only).
- **Policies without `qual` or `with_check`:** `2` — both intentional command-specific policies on `User` (`tenant_isolation_user_insert` for `INSERT` uses `WITH CHECK`; `tenant_isolation_user_select` for `SELECT` uses `USING`).
- **Unsafe runtime roles (`rolsuper` / `rolbypassrls` / `rolcreaterole` / `rolcreatedb`):** **`0`** for `hims_app` and `hims_audit_reader`.
- **`SECURITY DEFINER` inventory:** All **`13`** functions owned by `neondb_owner`, pinned to `search_path=public, pg_temp`, `PUBLIC` `EXECUTE = false`, `hims_audit_reader` `EXECUTE = false`. `audit_log_purge_sync` and `audit_log_seal_chain` are trigger-only (`hims_app` `EXECUTE = false`); the remaining `11` RPCs grant `EXECUTE` strictly to `hims_app`.
- **Dependency audit (`npm run audit:deps`):** **`AUDIT DEPS OK: critical=0, unallowlistedHigh=0, expiredAllowlist=0, allowlistedHigh=1`** (dev-only transitive `effect` under `prisma -> @prisma/config`).

---

## 2. Findings Remediated & Verified in Phase 17.2 (Migration #23 + Code)

| # | Severity | Finding | Remediation Applied | Verification |
|---|---|---|---|---|
| **C-01** | **CRITICAL** | Allergies & recent meds on merged duplicate source UHIDs were invisible in `saveConsultation` and `getPatient360View` | Screen `PatientAllergy`, `PrescriptionItem` (`orderBy createdAt DESC`), `PatientVital`, and `Consultation` across `[patientId, ...mergedSourceIds]` within tenant bounds | `phase17-2-audit.pg.test.ts` #2 (`Amoxyclav 625mg` on target catches source `Penicillin` allergy) |
| **C-02** | **CRITICAL** | `unmergePatientRecord` omitted `Bill`, `Payment`, `Discharge`, `QueueToken`, `WaitlistEntry`, `ConsultationAmendment`, allergy/appt `updatedAt`, used spoofable `admissionAt`, strict `>` skew, and unlocked peek target | Use DB `CURRENT_TIMESTAMP` for `mergedAt`, re-verify `source.mergedIntoPatientId === peek.mergedIntoPatientId` after lock, check all **11** clinical/financial tables with `>= since`, include `Admission.createdAt` & `updatedAt` | `phase17-2-audit.pg.test.ts` #2 (post-merge `Bill` triggers `409 UNMERGE_REQUIRES_CLINICAL_REVIEW`) |
| **C-03** | **CRITICAL** | `offerWaitlistVacancy` allowed multiple offers for 1 seat, unlocked candidate pick (silent overwrite / cancel resurrection), lacked `doctor.active` & `mergedIntoPatientId` checks; `cancelWaitlistEntry` lacked lock/CAS | Subtract active `OFFERED` holds from `effectiveCapacity`, check `doctor.active` + unmerged patient, select via single-query `FOR UPDATE OF w SKIP LOCKED`, guard `offer`/`cancel` with CAS | `phase17-2-audit.pg.test.ts` #3 (second offer on 1-seat slot -> `409 SLOT_FULL`) |
| **C-04** | **CRITICAL** | `NotificationDelivery` had no retry/stale-`PENDING` crash recovery processor, swallowed insert errors, missed transactional outbox insert, and used wrong template (`BOOKING_CONFIRMED`) | Insert `NotificationDelivery` (`PENDING`, `attempts=0`) inside `offerWaitlistVacancy` tx (transactional outbox), add `'WAITLIST_OFFER'` template, stop swallowing insert errors, add `recoverAndRetryNotifications` (recovers stale `PENDING > 5m` + due `FAILED` with backoff -> `DEAD_LETTER`) wired into cron sweep | `phase17-2-audit.pg.test.ts` #3 (10-min stale `PENDING` row recovered, `attempts: 1 -> 2`) |
| **H-01** | **HIGH** | `create_user_with_membership` `SECURITY DEFINER` lacked caller `ADMIN` check | Migration #23 enforces active `app.current_user_id` holding active `ADMIN` `FacilityMembership` in `(org, facility)` (`42501`) | `phase17-2-audit.pg.test.ts` #1 + `tenant-rls.pg.test.ts` #7 |
| **H-02** | **HIGH** | `list_user_facilities(p_user_id)` allowed cross-tenant enumeration without `app.current_user_id` binding and missed `d.active = true` | Migration #23 enforces `p_user_id = current_setting('app.current_user_id', true)` + `d.active = true`; `src/lib/auth.ts` sets GUC inside `$transaction` | `phase17-2-audit.pg.test.ts` #1 + `slice-a-scheduling.pg.test.ts` #1 |
| **H-03** | **HIGH** | Colliding `Facility.code` across tenants misrouted public slots/display and `listKioskSlots()` re-resolved via global code | Migration #23 `resolve_active_facility_by_code` fails closed (`0` rows) when `upper(btrim(code))` matches `>1` active facilities; `listKioskSlots` queries directly by `(device.organizationId, device.facilityId)` | `phase17-2-audit.pg.test.ts` #1 (`0` rows on colliding code) + `slice-d-patient-access.pg.test.ts` |
| **H-04** | **HIGH** | Guest booking cap (`maxActiveGuestBookingsPerPhone`) bypassed by any fresh `idempotencyKey` + check-then-act race | Check idempotency replay FIRST, then enforce cap unconditionally inside locked tx (`pg_advisory_xact_lock` on `guest_cap:facilityId:guestRefHash`) | `slice-d-patient-access.pg.test.ts` (`2/2`) |
| **H-05** | **HIGH** | Spoofable `x-vercel-forwarded-for` / `x-real-ip` / XFF trusted by default; `clearLoginFailures()` wiped global `emailKey` & `ipKey.lockedUntil` | Fail closed to `"unknown"` unless `VERCEL=1` / `TRUST_PROXY_PLATFORM=vercel` / `TRUSTED_IP_HEADER` / `TRUST_X_FORWARDED_FOR=true`; split comma-separated `x-vercel-forwarded-for`; `clearLoginFailures` clears ONLY `ipEmailKey` | `tests/unit/rate-limit.test.ts` (`7/7`) |
| **H-06** | **HIGH** | Allergy `norm()` missed NFKC, zero-width invisibles, non-ASCII hyphens, `amoxyclav`/`sulpha`/`sulphamethoxazole`, and matched inorganic `sulfate` salts; `conflictDigest` missed `instructions` & `appointmentId` and used `localeCompare` | Upgraded `norm()` + token matching + `INORGANIC_SULFUR_SALT` exclusion + `instructions` & `appointmentId` in digest + code-unit sort; `icd10Code` uppercased & permits `U` chapter (`U07.1`); `priorMeds` ordered `createdAt DESC`; `DBP < 50` & mild hypothermia `35.0–35.9` flagged | `tests/unit/clinical-safety.test.ts` (`7/7`) |
| **H-07** | **HIGH** | `PATIENT_MERGED` missing on `appointment`, `admission`, `billing`, `patient update`, `updatePatientAllergyStatus`; transitive chains (`A -> B -> C`) allowed | Added `PATIENT_MERGED` guards + explicit `organizationId`/`facilityId` predicates across all 5 services + `MERGE_CHAIN_NOT_ALLOWED` + CAS on `updatePatientAllergyStatus` | `phase17-2-audit.pg.test.ts` #2 + `concurrency-locks` + `workflow-rbac` + `security-routes` |
| **H-08** | **HIGH** | Waitlist cron pre-queried IDs outside `SKIP LOCKED`, lacked per-facility `try/catch`, and ran DLQ update inside `AuditLog` tx | Single-query `FOR UPDATE SKIP LOCKED` claim loop (`limit 200` on cron), per-facility `try/catch`, DLQ update decoupled from `AuditLog` insert | `phase17-1-hardening.pg.test.ts` + `phase17-2-audit.pg.test.ts` |
| **H-09** | **HIGH** | `scripts/check-invariants.ts` set `requireContiguousLinks: false`; `verify-audit-exports.ts` skipped hash check when `prevAnchor` missing; `exportAuditLogsSnapshot` silently reset unanchored cursors to genesis; `verify-audit-export.ts` auto-trusted bundle `public-key.pem`; `audit-export.ts` used `!==` on HMAC | Enforced cross-batch `requireContiguousLinks: true` + `expectedInitialPrevHash`, fail-closed missing `prevAnchor` + `fromSeq ASC, lastSeq ASC`, rejected unanchored cursor in `exportAuditLogsSnapshot`, blocked bundle-local `public-key.pem` under `--require-signature`, `timingSafeEqual` on HMAC | `npm run verify:invariants` (`180` hashes) + `npm run audit:verify:exports` (`11` checkpoints) |
| **M-01** | **MED** | `resolve_queue_token_by_code` omitted `Organization.active = true`; `list_active_facility_contexts()` missing conditional `hims_app` grant in migration history | Hardened inside migration #23 + matching tenant predicates on joins | `verify:pg-objects` + `verify:privileges` + `slice-d-patient-access.pg.test.ts` |
| **M-02** | **MED** | Department-scoped kiosk could check in tokens belonging to other departments | `kioskCheckInByCode` enforces `row.department_id === device.departmentId` when kiosk is department-scoped | Static review + `slice-d-patient-access.pg.test.ts` |
| **M-03** | **MED** | `DOCTOR` care-relationship included `CANCELLED` appointments | Excluded `status: { not: "CANCELLED" }` in `assertDoctorPatientCareRelationship` | `phase17-1-hardening.pg.test.ts` |
| **M-04** | **MED** | `CLINICAL_HAZARD_REGISTER.md` tech-control descriptions drifted from implemented code | Reconciled all 7 rows (`CH-01`–`CH-07`) to exact code/schema reality; **all remain `UNVALIDATED`** | Manual doc review |
| **L-01** | **LOW** | `jwtVerify` lacked `algorithms: ["HS256"]` & role enum check; `CRON_SECRET` compared raw lengths before `timingSafeEqual` | Added `algorithms: ["HS256"]` + explicit role enum guard; SHA-256 hash both secrets before `timingSafeEqual` | `authz-matrix.test.ts` (`101` handlers) + unit tests |

*(Note: `user-service.ts` also added cross-org global-mutation guards against `input.password`/global `role`/`active`, though under `hims_app` `FORCE RLS` a cross-org count returns `0` — see Open Item #6 below.)*

---

## 3. Observed Verification Evidence (Phase 17.2)
- **`npm run typecheck && npm run lint && npm run build:webpack`:** Exit `0` (`0` errors, `0` warnings).
- **`npx vitest run`:** **`34/34` files, `172/172` tests passed** (`2.32s`).
- **Migration #23 (`20261226000000_phase17_2_audit_remediation`) on `himss2-dev`:** Applied cleanly; `prisma migrate diff --exit-code` **`No difference detected.`**; `PG_OBJECTS OK` (`35` RLS, `78` CHECKs, `50` tenant indexes, `13` `SECURITY DEFINER` helpers); `PRIVILEGES OK` (`36` tables, `11` `hims_app` helpers); strict contiguous **`INVARIANTS OK`** (`9` occupied beds == `9` active admissions, `29` bills, **`180` `AuditLog` hashes**); fail-closed **`AUDIT EXPORTS RECONCILED OK`** (`11` `COMPLETE` checkpoints).
- **Real PostgreSQL (`himss2-dev` direct, `27/27` passed across 6 suites):**
  - `tests/pg/phase17-2-audit.pg.test.ts`: **`3/3`** (`51.6s`)
  - `tests/pg/phase17-1-hardening.pg.test.ts`: **`4/4`** (`114.4s`)
  - `tests/pg/slice-e-clinical-safety.pg.test.ts`: **`6/6`** (`115.8s`)
  - `tests/pg/slice-d-patient-access.pg.test.ts`: **`2/2`** (`79.7s`)
  - `tests/pg/slice-a-scheduling.pg.test.ts`: **`4/4`** (`64.7s`)
  - `tests/pg/tenant-rls.pg.test.ts`: **`8/8`** (`46.6s`)

---

## 4. Open Risks & Mandatory Pre-Pilot Release Gates (Honest Backlog)

> All six gates below **must** be cleared before onboarding real patient data or starting Phase 18 clinical integrations.

1. **CRITICAL — Real OTP Challenge Binding & Paid SMS/WhatsApp (`VerificationProvider`):** `DemoStubVerificationProvider` (`"000000"`) still returns `demoCodeHint` in dev/staging when `ENABLE_DEMO_VERIFICATION=true` and lacks per-challenge DB state `(challengeId, phoneHash, hashedOtp, expiresAt, consumedAt, attempts)`. Replace with a TRAI-DLT SMS OTP provider + WhatsApp Business API + consent preferences + upstream `idempotencyKey` forwarding before any public exposure.
2. **HIGH — Atomic Single-Tx `acceptWaitlistOffer` & Queue/Consultation Sync:** `acceptWaitlistOffer` still runs across 3 transactions (factor `issueTokenForSlotInTx` in a follow-up PR before pilot to eliminate any crash orphan window); `saveConsultation` and `transitionQueueToken("COMPLETE")` should synchronize `QueueToken`/`QueueSession.currentTokenId` atomically.
3. **HIGH — External Scheduler, Public Rate Limits & Bot Defense:** Wire Vercel Pro cron or external scheduler to `POST /api/cron/waitlist-expire` (now draining expiry + stale/failed `NotificationDelivery` retries); add Cloudflare Turnstile/CAPTCHA + WAF rate limiting on public `GET` endpoints and failed `x-kiosk-token` probes; add HMAC `PHONE_HASH_SECRET` replacing unsalted SHA-256 on `guestRefHash`/`AuditLog.phoneHash`.
4. **HIGH — `src/proxy.ts` Origin / Cookie Hardening & Multi-Org `updateUser` RPC:** Configure explicit `APP_ORIGIN` allowlist (compare full scheme+host+port instead of leftmost `x-forwarded-host`), default `COOKIE_SECURE=true` in real production (drop unprefixed `hims_session` fallback on HTTPS), and add a narrow `SECURITY DEFINER` check for cross-org active memberships in `updateUser` (since `FORCE RLS` hides other orgs from `hims_app`).
5. **HIGH — Audit Chain v2 & Owner-Safe Triggers:** Add `organizationId`/`facilityId` into a v2 `AuditLog.recordHash` preimage, forbid `audit_log_purge_sync` from rewinding `lastSeq` below `AuditChainState.lastSeq`, add append-only DB triggers on clinical/payment/merge ledgers (defense-in-depth beyond `hims_app` ACLs), enforce `>=` / `FOR SHARE` `PATIENT_MERGED` locking inside `issueTokenForSlot` + `matchOrCreatePatient`, and add Phase 17/17.1 table checks to `scripts/check-invariants.ts`.
6. **MANDATORY HUMAN / EXTERNAL GATES:**
   - **Independent external penetration test / application security review** (someone other than the implementation author).
   - **Practicing clinician sign-off** on all 7 hazards in [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md) (incl. persistent `PatientIdentityBanner` on `/consultations`, `tempCelsiusTenths`/`heightCmTenths` UCUM scale labels for Phase 18 FHIR, adult vs pediatric vitals, and Indian drug formulary / RxNorm / SNOMED licensing).
   - **Staging pilot simulation** (synthetic patients, physical kiosk tablets, thermal printers, downtime drill, `DPDP Act 2023` governance & India `ap-south-1` residency).
   - **Formal release sign-off** prior to any production deployment or Phase 18 kickoff.

---

## 5. Controls That Independently Held Up Under Inspection
- All `13` `SECURITY DEFINER` functions pin `SET search_path = public, pg_temp` with zero string-interpolated SQL and `PUBLIC` revoked.
- `src/proxy.ts` strict per-request CSP nonces (`'strict-dynamic'`, zero `'unsafe-inline'`, `API_CONTENT_SECURITY_POLICY: default-src 'none'`).
- Kiosk credential isolation (`x-kiosk-token` only, zero staff cookies, SHA-256 hashed 256-bit tokens, `sessionStorage`).
- Zero-PII public tracking (`/queue/[code]`), TV board (`/display/[facilityCode]`), and local ISO 18004 SVG QR codes (`src/lib/qr-svg.ts`).
- `SlotInstance` single-RTT `FOR UPDATE` + `SlotInst_booked_no_oversell` CHECK + `uniq_active_patient_slot` partial unique index + exact-once `releasedAt` release.
- `hims_app` append-only ACLs (`SELECT, INSERT` only) on all 10 clinical/financial/audit ledgers; `hims_audit_reader` `SELECT`-only on `AuditLog` + `AuditExport` with zero PII table access.
