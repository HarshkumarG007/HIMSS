# TASK 002.1 — Security Remediation Matrix, Re-Audit Evidence & TASK 002.2 Architecture

> **Branch:** `feat/task002-platform-owner-governance` · **Draft PR:** [`#18`](https://github.com/HarshkumarG007/HIMSS/pull/18) (`DO-NOT-MERGE`)  
> **Migration Number:** **`#52`** (`20270124000000_task002_platform_owner_governance`) — **NOT** applied to Neon `himss2-dev` (`51`) or `production` (`16`).  
> **Future eMAR Gate:** **Migration `#53+`** (**UNAUTHORIZED** until M2/M3 clinician sign-off).  
> **Separate Statuses:** Engineering (`CI-VERIFIED` pending final commit CI + re-audit) · Clinical (`UNVALIDATED`, `CH-01`–`CH-17`) · Production (`FAIL / HARD RELEASE HOLD`, `RB-01`–`RB-10`).

---

## 1. Mandatory Remediation Matrix (P1-1 through P1-7)

| ID | Finding | Corrective Change & Files | DB / Runtime Invariant | Verification Test | Status |
| --- | --- | --- | --- | --- | :---: |
| **P1-1** | Shared `hims_app` role + wildcard `IS NOT NULL` RLS | Created dedicated `hims_platform` login role (`NOBYPASSRLS`) + `PLATFORM_DATABASE_URL` (`getPlatformPrisma()`, `503` in prod/preview if absent). Revoked all 8 `Platform*` tables + seq from `hims_app`; left `hims_app` with `EXECUTE evaluate_platform_feature_gate(text)` ONLY. Bound RLS to `is_active_platform_principal(...)`, session RLS to own-row OR owner, and `INSERT`/`UPDATE` on `PlatformOwner`, `PlatformFeaturePolicy`, `PlatformGlobalLockdown` strictly to `is_platform_owner(...)`. (`migration.sql`, `privilege-separation.sql`, `src/lib/prisma.ts`, `apply-privilege-separation.ts`, `verify-privileges.ts --require-platform-role`) | `hims_app` gets `42501` on all `Platform*` tables; `hims_platform` gets `42501` on all hospital tables; approver gets RLS error updating policies/lockdown/owner | `task002-platform-governance.pg.test.ts` (`hims_app`, `hims_platform`, `hims_audit_reader`, fake IDs, approver write denial, cross-principal session isolation) | Remediated |
| **P1-2** | Stateless replayable MFA challenge + ignored `locked_until` | Added RPC-only `PlatformMfaChallenge` (0 direct grants, 0 RLS policies, SHA-256 `tokenHash`, `purpose IN ('LOGIN','STEP_UP','PASSKEY_LOGIN')`, `attempts <= maxAttempts=5`, `consumedAt`, `expiresAt`). Added `reserve_platform_mfa_challenge_attempt` (qualified `c."attempts"`), `consume_platform_mfa_challenge_totp`, `consume_platform_mfa_challenge_recovery` enforcing `purpose = 'LOGIN'` and `lockedUntil`. (`migration.sql`, `platform-governance-service.ts`) | Strictly 1 consumption; max 5 reservations; `LOCKED`/`EXPIRED`/`CONSUMED` rejected atomically | `task002-platform-governance.pg.test.ts` (`maxAttempts=5 -> EXHAUSTED`, locked session returns 0 rows) | Remediated |
| **P1-3** | Step-up MFA & multi-session lockout bypass | Added IP (`5/10m`) + `enforceActorRateLimit(principal.id, ...)` (`5/10m`) on `POST /api/platform/auth/step-up`, live TOTP only (no recovery codes), atomic `record_platform_owner_auth_failure`, bulk revocation of all active sessions on lockout (across password, MFA, passkey, and step-up paths), and `lockedUntil` enforcement inside `read_platform_session_by_hash` and `consumeValidDualApprovalInTx`. (`step-up/route.ts`, `platform-governance-service.ts`, `migration.sql`) | Locked principal loses ALL active sessions and fails `read_platform_session_by_hash` immediately | `task002-platform-governance.pg.test.ts` (locked session check + expired-lock counter reset) | Remediated |
| **P1-4** | TOCTOU replay/resurrection races | Moved TOTP step replay, recovery-code consumption (`jsonb_agg` + `sessionVersion + 1` + prior session revoke), lockout counter updates, and passkey `signCount` updates inside `SECURITY DEFINER` RPCs taking `SELECT ... FOR UPDATE` locks in deterministic order (`PlatformMfaChallenge` -> `PlatformOwner` -> `PlatformSession`). | Single winner under `runWithBarrier` concurrency | `task002-platform-governance.pg.test.ts` (concurrent recovery race, concurrent TOTP race, concurrent passkey `signCount` race) | Remediated |
| **P1-5** | Forkable / divergent / unlocked SHA-256 audit chain | Added singleton `PlatformAuditChainState` (0 runtime grants, 0 policies, guard trigger blocking DELETE/`id` mutation/`highWaterSeq` rewind) + serialized `BEFORE INSERT` `SECURITY DEFINER` trigger `trg_platform_audit_event_seal_chain` hashing `public.canonicalize_jsonb(...)` over post-truncation `NEW.*` incl. `detailsJson` (`HOS-PLATFORM-AUDIT-v1`). `record_platform_anonymous_audit` invoked via `$executeRaw` (void RPC); errors emit `[PLATFORM_AUDIT_ALERT]`. | Strictly contiguous `seq`, `prevHash = prior.recordHash`, unbroken under concurrency | `task002-platform-governance.pg.test.ts` (6 concurrent inserts + PostgreSQL `canonicalize_jsonb` recomputation check + `UPDATE`/`DELETE` denial) | Remediated |
| **P1-6** | Dual-approval role/race/lockdown TOCTOU flaws | Enforced `PLATFORM_SECURITY_APPROVER` role in both `decide` and `consumeValidDualApprovalInTx`, atomic `updateMany` CAS on policy `version`, approval `status`, and `PlatformGlobalLockdown.version` (`setPlatformGlobalLockdown` + `executePlatformApprovalRequest`). Persisted `EXPIRED` outside rolled-back tx. Enforced `approval.createdAt >= lockdown.activatedAt` + `approver.lockedUntil` check. Added `trg_platform_approval_lifecycle` freezing `id`, `actionType`, `requesterPrincipalId`, `targetFeatureKey`, `payloadJson`, `reason`, `createdAt`, `expiresAt`. Implemented `POST /api/platform/approvals/[id]/execute` for all 4 action types + UI buttons. | Self-approval rejected by `PlatAppr_no_self_approval`; `PENDING -> EXECUTED` & `createdAt` tampering rejected by trigger | `task002-platform-governance.pg.test.ts` (self-approval CHECK + lifecycle trigger + `createdAt` immutability) | Remediated |
| **P1-7** | Feature gate not enforced in hospital APIs | Added `src/lib/platform-security/runtime-gate.ts` (`assertHospitalFeatureEnabled` calling `hims_app`'s single `evaluate_platform_feature_gate` RPC, failing closed on missing row / kill switch / lockdown -> `403`, DB error -> `503 FEATURE_GATE_UNAVAILABLE`). Wired across **38** non-safety-critical hospital API route files (**57** handler call sites) spanning implemented innovation pillars/breakthroughs. | All 17 areas seeded `false`; CI `browser-verify` explicitly flips `demoEnabled=true` strictly on ephemeral DB | `tests/integration/platform-runtime-gate.test.ts` (`POLICY_MISSING`, `KILL_SWITCH_ACTIVE`, `GLOBAL_LOCKDOWN` -> `403 FEATURE_LOCKED_BY_GOVERNANCE`) | Remediated |

### Explicit Safety-Critical & Care-Continuity Kill-Switch Exemptions (10 endpoints)
These endpoints intentionally **stay accessible** during feature kill switches so active patient safety & legal rights are never stranded:
- `POST /api/clinical/alerts/[id]/acknowledge` & `/escalate` (closing active alerts)
- `GET /api/patients/[id]/safety-summary` (active allergy & clinical safety warning display)
- `POST /api/pharmacy/batches/[id]/recall` (recalling hazardous drug lots)
- `POST /api/lab/orders/[id]/ack-critical` (acknowledging life-threatening lab results)
- `POST /api/ops/emergency-transfers/[id]/status` (progressing ongoing emergency transfers)
- `POST /api/ops/blood-bank/[id]/issue` (issuing blood units for active clinical care)
- `POST /api/ops/ambulances/dispatch` (dispatching emergency ambulances)
- `POST /api/interoperability/abdm-consents/[id]/revoke` & `DELETE /api/health-records/share/[id]` (DPDP/ABDM consent withdrawal)
- `GET/POST /api/clinical-safety/incidents` (adverse-event incident reporting)

---

## 2. Targeted P2 & P3 Remediation Summary

| ID | Status | Summary |
| --- | :---: | --- |
| **P2-1** | Resolved | `isStrictSecurePlatformCookieMode()` rejects unprefixed `hos_platform_session` in prod/strict cookie mode; `URIError` guarded. |
| **P2-2** | Resolved | `PLATFORM_SESSION_SECRET` required & distinct from `AUTH_SECRET` in prod/preview; documented in `.env.example` alongside `PLATFORM_DATABASE_URL` & `HOSPITALOS_GOVERNANCE_ENV`. |
| **P2-3** | Resolved (Auth Assertion) | Fixed `signCount === 0` downgrade bug (`passkey.ts`), switched `consume_platform_passkey_login` to `bigint` (`0..4294967295` preventing `uint32` `22003` overflow), enforced strict `APP_ORIGIN` fail-closed `503` in prod/preview, switched `beginPlatformPasskeyLogin` to always return `allowCredentials: []` (discoverable credentials — genuinely zero email/credential/lockout enumeration), added DB-backed `PASSKEY_LOGIN` RPCs + WebAuthn UI button + direct PG test (`reserve_platform_passkey_challenge` & `3_000_000_000n` race). *(Passkey registration attestation parser requires audited CBOR/FIDO MDS lib; credentials are provisioned out-of-band as SPKI PEMs.)* |
| **P2-4 / P2-5** | Resolved | Both `pilot` and `prod` require `releaseGateApproved`, clinical/regulatory refs, explicit non-empty allow-lists (no allow-all `[]`), and bounded `reviewExpiresAt` (max 90 days, unexpired). `409 KILL_SWITCH_ACTIVE` returned instead of silent overwrite. |
| **P2-6** | Resolved | Recovery codes disallowed on step-up; recovery-code login sets `stepUpVerifiedAt = null` and revokes all prior active sessions. |
| **P2-7** | Resolved | Recursive, depth-bounded (6), cycle-safe `sanitizeAuditDetails` catches compound secret keys (`smtpPassword`, `refreshToken`, etc.) while preserving non-secret `*Key` fields (`targetFeatureKey`, `idempotencyKey`). |
| **P2-8** | Documented | `FORCE RLS` + `SECURITY DEFINER` owner `BYPASSRLS` requirement explicitly documented in `migration.sql` header. |
| **P2-9** | Resolved | Expired-lock `failedLoginCount` resets to `1`; generic `401` on locked login & step-up. |
| **P2-10** | Resolved (API) / Partial (UI) | `POST /api/platform/approvals/[id]/execute` covers all 4 action types; UI exposes Request Release Approval, Approve/Reject (approver-only), and Execute (owner-only). Full forms for `ASSIGN_*_REF` / `RELEASE_GATE_ENABLE_PROD` staged with TASK 002.2. |
| **P3-1..P3-9** | Mostly Resolved | Added `jsonb_typeof = 'object'` CHECKs on `payloadJson`/`detailsJson`, `isWithinPasswordByteLimit`, rollback active-flag guard + `PlatformFeaturePolicy` guard + safe `DROP TRIGGER`, `verify-privileges.ts` checking `hims_platform` 14 RPCs/schema/default ACLs/sequences (`--require-platform-role` in CI), and expanded PG concurrency/RLS/recompute tests. |

---

## 3. TASK 002.2 — Deferred Owner-Protection Architecture (NOT Active Today)

Explicitly labeled **Not Implemented / Planned** in `/platform-admin` and never advertised as active:
1. **Trusted-Device Registration & Revocation:** Per-device WebAuthn-bound keypair (`PlatformTrustedDevice` table, 0 clinical FKs), explicit owner approval workflow, revocation triggers immediate `PlatformSession` invalidation. Must **never** bypass MFA.
2. **Optional IP / CIDR Allowlisting:** Configurable per-principal / global CIDR list stored in `PlatformSecurityPolicy`, evaluated strictly against trusted edge IP headers (`extractClientIp()`). Never the sole auth control; requires break-glass dual-approved override path to prevent self-lockout.
3. **Independent Out-of-Band Account Recovery:** Dual-approver (`PLATFORM_SECURITY_APPROVER` + independent out-of-band identity confirmation) recovery ceremony resetting TOTP/passkey + rotating `sessionVersion` + revoking all sessions + emitting immutable audit event.
4. **Security Notification Channels & Anomaly Monitoring:** Real email/SMS/webhook dispatch (requires verified production provider — zero fake sends) for new sign-in, recovery-code use, lockout, lockdown, and kill-switch events.
5. **Passkey Registration Attestation Ceremony & Approval Ref UI Forms:** Full WebAuthn registration (`CBOR`/COSE attestation verifier via audited dep when authorized) + UI forms for `ASSIGN_CLINICAL_APPROVAL_REF` / `ASSIGN_REGULATORY_APPROVAL_REF` / `RELEASE_GATE_ENABLE_PROD`.

---

## 4. Exact Remaining Release Blockers

- **PR `#18` Independent Re-Audit Verdict (`0140cfb`):** **`CONDITIONAL PASS`** — Zero P0/P1 bypasses; follow-up commit closes the 4 reported P2/P3 defects (`allowCredentials: []` discoverable enumeration fix, `bigint` `signCount`, strict `APP_ORIGIN` fail-closed, 4 safety-continuity route exemptions, password-lockout session revoke, `!rolreplication` check, exact `38` route files / `57` handler call sites count). Keep Draft until final CI is green and merge is explicitly authorized.
- **Isolated `himss2-dev` Runtime Prerequisite:** Provision `hims_platform` DB role (`NOBYPASSRLS`) + distinct `PLATFORM_DATABASE_URL` + distinct `PLATFORM_SESSION_SECRET` (≥32 chars) in Preview **before** approving any `himss2-dev` migration `#52` apply.
- **Clinical & External Production Blockers (unchanged):** `CH-01`–`CH-17` (`UNVALIDATED`), eMAR Migration `#53+` (`UNAUTHORIZED`), `RB-01`–`RB-10` (`VAPT`, `TRAI-DLT`/WhatsApp, DPDP/CDSCO/MHCA/THOTA counsel, non-placeholder legal contact, DR SLA, signed installers). Production verdict remains **`FAIL / HARD RELEASE HOLD`**.
