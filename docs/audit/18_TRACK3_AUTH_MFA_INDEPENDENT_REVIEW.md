# Track 3 — Fresh Independent Auth, MFA & Cryptography Security Review (`6a1de3b`)

**Review Date:** 2026-12-23 (IST)  
**Target Commit:** `6a1de3b` on `feature/e3-auth-security-hardening`  
**Reviewer:** Fresh-context, independent, read-only `research` subagent (`5ef94688-64e9-4f3c-8466-0616e1a6ee8e`) — zero inherited conversation context, zero prior audit docs consulted, zero files modified, zero exploit payloads generated.  
**Track 3 Auth/MFA Verdict:** **`CLOSED` — `0 P0`, `0 P1`, `0 P2` Open** *(Track 3.6 remediations independently re-verified `VERIFIED_CLOSED` by `5ef94688-64e9-4f3c-8466-0616e1a6ee8e`; initial `6a1de3b` verdict was `CONDITIONAL HOLD`.)*  
**Overall Production Release Verdict:** **`FAIL` / `HARD HOLD`** *(all 6 external Batch E3 release gates and clinician sign-off on `CH-01`–`CH-07` remain outstanding; Phase 18 `ADR-032` remains `PROPOSED`, docs-only).*

---

## 1. Executive Summary & Classification Counts

Core authentication gating (zero session cookie before MFA completes), `FORCE RLS` deny-all isolation on all 4 global auth/MFA tables, bearer `challengeHash` RPC binding, non-UTC RPC timestamp normalization, `updateUser` cross-facility locking, and atomic single-use recovery/reset token consumption are verified `PASS`.

However, this fresh review uncovered **one `P1` defect (`F-01`)** breaking 6-digit TOTP brute-force resistance (TOCTOU attempt-cap race + missing MFA endpoint rate limits + pre-MFA login failure clearing + unthrottled disable) and **five `P2` defects (`F-02`–`F-06`)** covering password-reset enumeration/timeout, pre-MFA session persistence, admin `updateUser` token/challenge revocation, AES-256-GCM AAD/key separation/rotation, and weak production secret enforcement.

| Classification | Findings Count | Priority Areas at This Severity |
|---|---|---|
| **`P0` (Critical)** | **0** | 0 |
| **`P1` (High)** | **1** (`F-01`) | 3 (MFA enrollment, Login, Challenge security) |
| **`P2` (Medium)** | **5** (`F-02`–`F-06`) | 4 (Recovery codes, Password reset, Session invalidation, Cryptography) |
| **`P3` (Low)** | **4** (`F-07`–`F-10`)* | 1 (Facility switching) |
| **`PASS`** | — | Individual controls itemized in Section 5 |

*\*`F-10` consolidates 9 distinct low-severity defense-in-depth items plus 1 minor `APP_ORIGIN` scheme note.*

**Remediation & CI Status:** **Track 3.6 CLOSED & INDEPENDENTLY VERIFIED** — see Section 6 below for failing-before → passing-after evidence and the two-round independent re-verification rulings (including `R-01`, `R-02`, and `R-03`). **No push, PR, or merge executed yet** (awaiting explicit user go-ahead).

---

## 2. Priority-Area Matrix (All 8 Required Areas)

| # | Priority Area | Status | Key Findings | Primary Files & Lines Audited |
|---|---|---|---|---|
| 1 | **MFA enrollment** | `P1` | `F-01`, `F-03`, `F-09`, `F-10.9` | `src/lib/totp.ts:222-254`; `src/services/mfa-service.ts:41-77,123-403`; `src/app/api/auth/mfa/{enroll,verify-enrollment}/route.ts`; `src/app/api/auth/login/route.ts:204-224`; `prisma/seed-data.ts:62-73`; migrations `#29:6-13`, `#31:19-33,148-496` |
| 2 | **Login** | `P1` | `F-01`, `F-03`, `F-07` | `src/app/api/auth/login/route.ts:1-280`; `src/lib/auth.ts:1-269`; `src/lib/session-token.ts:1-192`; `src/lib/rate-limit.ts:40-77,337-485`; `src/components/LoginForm.tsx:1-436`; `src/app/(auth)/login/page.tsx:1-60`; `src/lib/redirect.ts`; `src/lib/kiosk-auth.ts`; `src/app/api/cron/waitlist-expire/route.ts` |
| 3 | **Challenge security** | `P1` | `F-01`, `F-08`, `F-09`, `F-10.8` | `src/services/mfa-service.ts:79-107,123-138,281-345,421-567`; `src/app/api/auth/mfa/challenge/route.ts:8-45`; `src/validators/mfa.ts:1-52`; migration `#31:88-183,300-795` |
| 4 | **Recovery codes** | `P2` | `F-05`, `F-01`, `F-08` | `src/lib/totp.ts:5,24-26,181-203`; `src/services/mfa-service.ts:313-315,496-525,616-644`; migrations `#29:39-59`, `#31:456-470,713-795,858-883` |
| 5 | **Password reset** | `P2` | `F-02`, `F-06`, `F-10.2/5/6/10` | `src/services/password-reset-service.ts:1-222`; `src/lib/password-reset-delivery.ts:1-175`; `src/app/api/auth/password-reset/{request,confirm}/route.ts`; `src/app/(auth)/{forgot-password,reset-password}/page.tsx`; `src/validators/password-reset.ts:1-21`; `next.config.ts:13`; migrations `#30:1-209`, `#31:900-1053` |
| 6 | **Facility switching** | `P3` | `F-09` | `src/app/api/auth/switch-facility/route.ts:1-168`; `src/app/api/auth/facilities/route.ts:1-18`; `src/proxy.ts:27-45,168-219`; `src/lib/facility-fetch.ts:1-191`; `src/components/AppShell.tsx:86-170`; `src/services/user-service.ts:155-453`; migrations `#28:1-70`, `#31:35-85` |
| 7 | **Session invalidation** | `P2` | `F-03`, `F-04`, `F-09`, `F-10.1` | `src/lib/auth.ts:59-75,94-180`; `src/proxy.ts:221-249`; `src/app/api/auth/logout/route.ts:1-43`; `src/services/user-service.ts:384-428`; `src/app/(dashboard)/layout.tsx:13-16`; migrations `20261230000000:58-103`, `#31:360-496,879-895,1011-1035` |
| 8 | **Cryptography** | `P2` | `F-05`, `F-06`, `F-10.3/7` | `src/lib/totp.ts:1-255`; `src/lib/session-token.ts:119-191`; `src/lib/password.ts:1-19`; `src/lib/password-reset-delivery.ts:20-50`; `src/lib/otp-crypto.ts:1-105`; `src/lib/qr-svg.ts:1-350`; `src/validators/auth.ts:21,37`; `src/validators/password-reset.ts:19` |

*Note:* `src/lib/env.ts` does not exist. `@prisma/adapter-pg` `formatDateTime` (`node_modules/@prisma/adapter-pg/dist/index.js:365-394`) was directly verified to emit naive UTC `YYYY-MM-DD HH:mm:ss(.SSS)`. Coordinator also independently spot-checked live code lines for `F-01`, `F-02`, `F-05`, `F-06`, and `F-09` prior to writing this report.

---

## 3. Detailed Findings

### `F-01` (`P1`) — TOTP / MFA Brute-Force Resistance Broken (TOCTOU Race, Missing Rate Limits, Pre-MFA Failure Clearing, Unthrottled Disable)
- **Status:** **OPEN**
- **Areas:** MFA Enrollment, Login, Challenge Security, Recovery Codes
- **Locations:**
  - `src/services/mfa-service.ts:281-311` (`confirmMfaEnrollment`)
  - `src/services/mfa-service.ts:442-515` (`verifyMfaLoginChallenge`)
  - `src/services/mfa-service.ts:579-630` (`disableMfaForUser`)
  - `src/app/api/auth/mfa/{challenge,enroll,verify-enrollment,disable}/route.ts:8-20`
  - `src/app/api/auth/login/route.ts:201`
  - `prisma/migrations/20270103000000_track3_security_review_fixes/migration.sql:127-143, 595-663`
- **Root Cause & Impact:**
  1. `verifyMfaLoginChallenge` performs a non-locking `SELECT FROM public.read_mfa_challenge_material(...)`, verifies the TOTP code in Node, and increments `attempts` separately via `record_mfa_challenge_failure` afterward (same pattern on recovery mismatch and `ENROLL_REQUIRED` in `confirmMfaEnrollment`). Concurrent requests simultaneously observe `attempts = 0 < 5` and can evaluate more than 5 distinct 6-digit codes against one challenge.
  2. None of `/api/auth/mfa/{challenge,enroll,verify-enrollment,disable}` invoke `enforceClientIpRateLimit` or `enforceActorRateLimit` (only `assertClientIpForRateLimit`, which merely rejects `"unknown"` in prod).
  3. `disableMfaForUser` and authenticated `confirmMfaEnrollment` (`actor !== null`) have zero persistent attempt cap and zero rate limit.
  4. `login/route.ts:201` calls `clearLoginFailures(clientIp, email)` immediately after password verification — *before* MFA completes — deleting `login:ip_email:${ip}:${email}` so a single IP holding a compromised password can repeatedly mint fresh challenges with `attempts = 0` up to the `ipKey` burst limit (50 / 2 min).
- **Recommended Remediation:**
  1. Add an atomic `reserve_mfa_challenge_attempt(p_challenge_hash)` `SECURITY DEFINER` RPC (`FOR UPDATE` lock + attempt reservation *before* returning secret material to Node).
  2. Enforce IP + actor/challenge rate limits across all 4 MFA endpoints and cap fresh challenge minting per `userId` window (e.g., 10 / 15 min).
  3. Move `clearLoginFailures(clientIp, email)` to after MFA succeeds, and add persistent per-user failure throttling on `disableMfaForUser` and authenticated `confirmMfaEnrollment`.
- **Required Regression Test:** `runWithBarrier` 20 concurrent guesses against `LOGIN_MFA` & `ENROLL_REQUIRED` (assert `<= 5` evaluated and 6th valid code rejected); HTTP `429` tests on all 4 MFA endpoints and challenge-minting bursts.

---

### `F-02` (`P2`) — Password Reset Enumeration Oracle & Missing Resend Fetch Timeout
- **Status:** **OPEN**
- **Area:** Password Reset
- **Locations:** `src/services/password-reset-service.ts:91-143`; `src/lib/password-reset-delivery.ts:91-121, 157-175`
- **Root Cause & Impact:**
  - `buildPasswordResetUrl()` and `provider.sendResetLink()` execute only inside `if (target)` (`password-reset-service.ts:109-116`).
  - Missing `APP_ORIGIN` in production throws `503 APP_ORIGIN_NOT_CONFIGURED` **only for existing active accounts** *after* invalidating their previous valid token, while unknown/inactive emails return `200 OK`.
  - Synchronous Resend HTTPS calls expose response-time separation and `503 PASSWORD_RESET_PROVIDER_ERROR` strictly for existing active accounts.
  - `ResendPasswordResetProvider.sendResetLink` omits `signal: AbortSignal.timeout(...)`.
- **Recommended Remediation:** Validate `APP_ORIGIN` (present, valid URL, `https:` in prod) inside `assertPasswordResetDeliveryReady()` before rate-limiting or DB writes; dispatch emails asynchronously or swallow/alert delivery errors while returning identical `200` body; add `signal: AbortSignal.timeout(5_000)`.
- **Required Regression Test:** Prod mode with unset `APP_ORIGIN` fails before token mutation; mocked Resend `500` yields identical HTTP status/body for existing, missing, and inactive emails.

---

### `F-03` (`P2`) — Pre-MFA Password-Only Sessions Survive MFA Enrollment & Admin Grace Expiry
- **Status:** **OPEN**
- **Areas:** Session Invalidation, MFA Enrollment, Login
- **Locations:** migration `#31:360-496` (`activate_mfa_enrollment`); `src/app/api/auth/mfa/verify-enrollment/route.ts:22-33`; `src/lib/auth.ts:94-129`; migration `20261230000000:58-103` (`load_session_user_context`)
- **Root Cause & Impact:** `activate_mfa_enrollment` does not bump `User.sessionVersion`, and `load_session_user_context` / `loadVerifiedUser` never check `mfa_enabled`, `payload.mfa`, or `mfa_grace_started_at`. Pre-MFA cookies remain valid for up to 8 hours after enrollment or after an `ADMIN` crosses the 7-day grace deadline.
- **Recommended Remediation:** Increment `User.sessionVersion` inside `activate_mfa_enrollment` (re-mint cookie with `mfa: true` on authenticated `verify-enrollment`, or clear cookie requiring re-auth); return `mfa_enabled` and `mfa_grace_started_at` from `load_session_user_context` and reject stale password-only sessions in `loadVerifiedUser`.
- **Required Regression Test:** Enroll MFA in context B while context A holds a password-only cookie → assert context A receives `401` on `/api/auth/me`; repeat for `ADMIN` crossing the 7-day grace deadline mid-session.

---

### `F-04` (`P2`) — Admin `updateUser` Does Not Invalidate Open `PasswordResetToken` or `MfaChallenge` Rows
- **Status:** **OPEN**
- **Area:** Session Invalidation
- **Locations:** `src/services/user-service.ts:384-428`
- **Root Cause & Impact:** Admin password change, deactivation, or role change bumps `sessionVersion` but leaves open `PasswordResetToken` (up to 15 min) and `MfaChallenge` (up to 10 min) rows un-invalidated (`hims_app` has zero direct grants to those tables). Stale reset tokens can overwrite an admin emergency password reset; pre-change challenges can still complete; deactivation+reactivation within TTL revives old tokens/challenges.
- **Recommended Remediation:** Add a narrow tenant-`ADMIN`-gated `SECURITY DEFINER` RPC called inside `updateUser`'s transaction to invalidate open `MfaChallenge` rows (password/deactivation/role change) and open `PasswordResetToken` rows (password/global deactivation).
- **Required Regression Test:** Mint both token and challenge, invoke `updateUser` with `{ password }`, assert `invalidatedAt IS NOT NULL` and redemption fails `401`.

---

### `F-05` (`P2`) — AES-256-GCM Missing AAD Binding, Master-Key Reuse & Non-Functional Rotation
- **Status:** **OPEN**
- **Areas:** Cryptography, Recovery Codes
- **Locations:** `src/lib/totp.ts:9, 24-26, 72-99`; migration `#29:29` (`MfaFactor_secret_v1`)
- **Root Cause & Impact:** `encryptTotpSecret`/`decryptTotpSecret` omit `setAAD(...)` (`userId`, `factorId`, `keyVersion`), allowing ciphertext transplant across rows under DB write tampering. `deriveMfaSubkey` reuses the raw AES key directly as an HMAC-SHA256 key. Only a single `MFA_ENCRYPTION_KEY` and `^v1:` envelope are supported, coupling secret decryption, recovery-code HMACs, and in-flight challenge tokens during rotation.
- **Recommended Remediation:** Introduce a `v2:` envelope (CHECK `^v[12]:...$`) with HKDF-SHA256 purpose-separated keys (or dedicated `MFA_HMAC_KEY`), bind `v2|keyVersion|userId|factorId` via `setAAD(...)`, and support a versioned keyring for dual-key rotation.
- **Required Regression Test:** Assert cross-user/cross-factor AAD mismatch fails decryption; verify `v1` → `v2` dual-key migration decrypts legacy secrets cleanly.

---

### `F-06` (`P2`) — Weak Production Secret Length Enforcement & Silent `PASSWORD_RESET_HMAC_SECRET` Fallback
- **Status:** **OPEN**
- **Areas:** Cryptography, Password Reset
- **Locations:** `src/lib/session-token.ts:127-140`; `src/lib/password-reset-delivery.ts:20-38`
- **Root Cause & Impact:** `getJwtSecretKey` only warns (does not throw) for 16–31 char `AUTH_SECRET` in production. `getResetHmacKey` silently ignores a configured `< 32`-char `PASSWORD_RESET_HMAC_SECRET` and falls back to `AUTH_SECRET` (down to 16 chars) with zero warning or error.
- **Recommended Remediation:** Fail closed when `AUTH_SECRET.length < 32` in production; throw `503` whenever `PASSWORD_RESET_HMAC_SECRET` is present and `< 32` chars; warn or require it explicitly in production.
- **Required Regression Test:** Unit tests asserting production rejects 24-char `AUTH_SECRET` and 24-char `PASSWORD_RESET_HMAC_SECRET`.

---

### `F-07` (`P3`) — `emailKey` Accounting Can Lock Out Legitimate Multi-IP Users
- **Status:** **OPEN**
- **Area:** Login | **Locations:** `src/lib/rate-limit.ts:337-348, 403-410, 448-485`
- **Root Cause:** `reserveLoginAttempt` increments `emailKey` pre-auth and `clearLoginFailures` clears only `ipEmailKey`, so 1 prior failure from IP A + 9 valid logins from IP B triggers a 5-min global `emailKey` lockout.
- **Remediation:** Separate pre-auth reservation from confirmed failure counters (or exempt/decrement `emailKey` on full auth success after MFA).

---

### `F-08` (`P3`) — SQL Lock-Order Inversion (AB-BA Deadlock Risk)
- **Status:** **OPEN**
- **Areas:** Challenge Security, Recovery Codes, Password Reset | **Locations:** migration `#31:644-663, 726-745, 838-895, 994-1035`
- **Root Cause:** `complete_mfa_challenge_*` locks `MfaChallenge → UserMfaFactor`; `disable_user_mfa` locks `UserMfaFactor → UserMfaRecoveryCode → MfaChallenge → User`; `confirm_password_reset_token` locks `PasswordResetToken → User → MfaChallenge`. Concurrent calls risk `40P01` deadlocks (HTTP 500; rollback preserves invariants).
- **Remediation:** Standardize global lock ordering across all auth RPCs (`User → PasswordResetToken → MfaChallenge → UserMfaFactor → UserMfaRecoveryCode`).

---

### `F-09` (`P3`) — Auth Audit Log Integrity & Error-Mapping Gaps
- **Status:** **OPEN**
- **Areas:** Facility Switching, MFA Enrollment, Challenge Security, Session Invalidation
- **Locations:**
  1. `src/app/api/auth/switch-facility/route.ts:93-132`: `FACILITY_SWITCHED` commits *before* the `mfaStatus` `403` check.
  2. `src/services/mfa-service.ts:179-219, 288-354`: `42501`, `MFA_CHALLENGE_INVALID`, and `MFA_ALREADY_ENABLED_OR_MISSING` bubble as `500 INTERNAL_ERROR` instead of `401`/`403`/`409`.
  3. `src/app/api/auth/logout/route.ts:34`: `.catch(() => {})` swallows DB revocation errors silently.
  4. `src/services/mfa-service.ts:357-376, 535-556` & `src/services/password-reset-service.ts:118-140, 195-218`: audit rows commit in a separate transaction after the RPC.
  5. `src/app/api/auth/password-reset/confirm/route.ts:7-23`: omits `clearSessionCookie()` (still safely rejected server-side via `sessionVersion`).
- **Remediation:** Check `mfaStatus` inside `switch-facility`'s transaction prior to writing `FACILITY_SWITCHED` (log `FACILITY_SWITCH_DENIED` on refusal); map MFA SQL errors cleanly; log sanitized `[SESSION_REVOKE_ALERT]` on logout DB error; clear cookie on reset confirm; consider atomic audit inserts.

---

### `F-10` (`P3`) — Consolidated Defense-in-Depth Items
1. **`get_user_mfa_secret_for_disable`** (migration `#29:739-767`) omits active membership/org/facility checks (mitigated at runtime by `requireAuth()` + `disable_user_mfa`).
2. **Reset token in URL/history** (`src/app/(auth)/reset-password/page.tsx:8-11`): scrub `?token=` via `window.history.replaceState` after mount (`Referrer-Policy` already blocks cross-origin leakage).
3. **Bcrypt 72-byte truncation vs 128-char schema** (`src/lib/password.ts:1-18` vs `src/validators/{auth,password-reset}.ts`): align max UTF-8 bytes or adopt versioned pre-hash/Argon2id/scrypt.
4. **Migration `#29` bare `CURRENT_TIMESTAMP` backfill** (`migration #29:10-13`): non-UTC session during initial `#29` apply leaves non-null `mfaGraceStartedAt` shifted.
5. **Demo email gate absent on password-reset routes**: `@hims.demo` emails can still trigger reset tokens/emails in prod with Resend configured (login remains blocked).
6. **Single-IP password-reset suppression trade-off**: `pwreset:email:${email}` (3 / 15 min) lacks distinct-IP gating (availability trade-off against email bombing).
7. **Non-integer JWT `ver` check** (`src/lib/session-token.ts:174`): tighten to `Number.isInteger(payload.ver) && payload.ver >= 1`.
8. **Misleading SQL param name `p_challenge_id`** (`migration #31:595,631,713`): matches `challengeHash`, kept for signature compatibility; document explicitly.
9. **Password-only `ENROLL_REQUIRED` bootstrap**: inherent without an out-of-band bootstrap factor for overdue unenrolled admins.
10. **`buildPasswordResetUrl` (`src/lib/password-reset-delivery.ts:159-163`)**: accepts `http://` in prod via `/^https?:\/\//i` and does not catch malformed `APP_ORIGIN` URLs.

---

## 4. Missing Test Evidence (Separate from Confirmed Defects)

1. **MFA HTTP route handlers E2E in PG:** `track3-mfa.pg.test.ts` calls `mfa-service.ts` directly except for `login`; missing HTTP `Set-Cookie` (`mfa: true`), cookie clearing on `mfa/disable`, status-code mapping (`400`/`401`/`403`/`429`), and `GET /api/auth/mfa/status`.
2. **Challenge security PG matrix:** Missing cross-purpose swap, expired `expiresAt`, mid-flight deactivation/role-change invalidation, direct internal `challenge_id` probe on `complete_mfa_challenge_totp`/`recovery`, cross-challenge concurrent recovery-code replay, and concurrent invalid-code burst against the 5-attempt cap.
3. **Enrollment lifecycle & grace PG tests:** Missing facility-scoped `ADMIN` overdue enforcement, `ADMIN -> DOCTOR -> ADMIN` toggle retaining `mfaGraceStartedAt`, reseed idempotency test in PG, newly created `ADMIN` forcing immediate `ENROLL_REQUIRED`, expired `mfaGraceStartedAt`, and re-enroll revoking prior unused recovery codes.
4. **Non-UTC timezone coverage:** Only `read_mfa_challenge_material` is tested under `Asia/Kolkata`; write/expiry RPCs are untested in non-UTC sessions.
5. **Password reset PG/HTTP coverage:** Missing HTTP route test for `/api/auth/password-reset/confirm`, concurrent `requestPasswordReset` serialization, expired token rejection, inactive account behavior, `429` limits, live `getCurrentUser()` rejection of pre-reset JWT, `ResendPasswordResetProvider` error/timeout contract, and short `PASSWORD_RESET_HMAC_SECRET`.
6. **Facility switching & `updateUser` PG coverage:** `switch-facility` is unit-mocked only; missing real-PG tests for inactive org/fac, revoked membership, MFA-mandatory/overdue target, concurrent `sessionVersion` revocation, zero false `FACILITY_SWITCHED` audit rows, and `Facility.active=false`/`Organization.active=false` on the other membership in `phase17-3c-identity-auth.pg.test.ts`.
7. **Crypto & auth unit tests:** Missing `MFA_ADMIN_GRACE_DAYS` bounds, malformed ciphertext rejections (uppercase/truncated tag/unknown version), `AUTH_SECRET` 16–31 chars in prod, and cross-user AAD test (post-`F-05`).
8. **Cross-user `disable_user_mfa` & deadlock tests:** Missing `42501` check when `app.current_user_id <> p_user_id`, replay rejection on disable, open-challenge invalidation on disable, and barrier deadlock tests.

---

## 5. Explicitly Verified `PASS` Controls

- Zero session cookie before MFA completes (`login/route.ts:204-224`; `mfa/{challenge,verify-enrollment}/route.ts`).
- No unprefixed shadow cookies or bearer staff auth bypass (`session-token.ts:87-100, 159-191`; `auth.ts:182-189`); kiosk and cron auth isolated.
- Mandatory grace fail-closed on `NULL`, role toggle, and reseed (`totp.ts:243-246`; `login/route.ts:204`; `seed-data.ts:62-73`).
- Internal `challenge_id` bypass eliminated across all MFA challenge RPCs (`migration #31:603, 646, 728`).
- Cross-purpose and cross-facility/org challenge isolation enforced in SQL against active `User`, `FacilityMembership`, `Organization`, and `Facility`.
- Non-UTC Postgres timestamp safety in migration `#31` RPCs (`CURRENT_TIMESTAMP AT TIME ZONE 'UTC'`), matching `@prisma/adapter-pg` naive-UTC serialization.
- RFC 6238 TOTP correctness, 160-bit CSPRNG secret, full-window `timingSafeEqual`, and atomic DB `lastUsedStep` replay lock.
- Recovery code entropy (60 bits, zero modulo bias), domain-separated HMAC-SHA256, and atomic single-use `FOR UPDATE` consumption + revocation on re-enroll/disable.
- Password reset 256-bit CSPRNG tokens, domain-separated HMAC digests, `User FOR UPDATE` serialization, MFA preservation, and prod fail-closed provider check.
- Host-header/CSRF checks (`src/proxy.ts:103-166`), strictly non-authoritative `X-Expected-Facility-Id` assertion (`proxy.ts:183-216`), and pre-mount `AppShell` fetch interceptor (`AppShell.tsx:86-91`).
- `updateUser` cross-org/cross-facility protection including inactive other memberships and `User FOR UPDATE` lock (`migration #31:35-85`; `user-service.ts:279`).
- `ENABLE + FORCE ROW LEVEL SECURITY` deny-all, zero direct grants, and pinned `SET search_path = public, pg_temp` on all 4 global auth/MFA tables and their RPCs.
- Zero secret/token/code leakage in logs, audit metadata, or QR rendering (`src/lib/qr-svg.ts` local SVG); `AUTH_MAX_JSON_BYTES = 4096`, `.strict()` Zod schemas, and `Cache-Control: no-store`.
- `switch-facility` live verification + `mfa` claim gating (`switch-facility/route.ts:37-143`).
- Live session revocation on logout and user/membership/org/facility deactivation (`load_session_user_context`).
- Production demo-login gate and `DUMMY_PASSWORD_HASH` timing parity (`login/route.ts:137-176`).

---

## 6. Track 3.6 Remediation Closure & Two-Round Independent Re-Verification

### Failing-Before (`6a1de3b`) → Passing-After (Track 3.6) Evidence
| Finding | Failing-Before Reproduction (`6a1de3b`) | Passing-After Verification |
|---|---|---|
| **`F-01` (`P1`)** | `track3-6-auth-mfa.pg.test.ts` on PG 18 UTC evaluated **`11` of 12 concurrent invalid guesses** (`401`) on a single `maxAttempts = 5` challenge (`expected 11 to be <= 4`). | Atomic `reserve_mfa_challenge_attempt()` + atomic pre-reservation `enforceRateLimitBuckets` on `mfa_venroll_fail:user`, `mfa_fail:user`, `mfa_disable_fail:user` + deferred `clearLoginFailures` + minting cap: `<= 4` `401` / `>= 8` `429` on 12-way login burst; `5` `401` / `5` `429` on 10-way `disableMfaForUser` burst; 6th valid code rejected `429`. |
| **`F-02` (`P2`)** | `track3-6-regressions.test.ts`: `assertPasswordResetDeliveryReady()` did not validate `APP_ORIGIN` upfront; PG 18 test threw raw `Simulated Resend 500 outage` for active accounts. | Upfront `APP_ORIGIN` (`https:` in prod, loopback `http:` only when `COOKIE_SECURE=false`) + `AbortSignal.timeout(5_000)` + `try/catch` + Next.js `after()` offloading via `scheduleDelivery` (`request/route.ts`): `48/48` Vitest + `26/26` PG 18 PASS. |
| **`F-03` (`P2`)** | PG 18 test: pre-MFA password-only cookie returned **`200`** on `/api/auth/me` after MFA enrollment. | `activate_mfa_enrollment` bumps `sessionVersion` + `load_session_user_context` returns `mfa_enabled` & `mfa_grace_started_at` + `loadVerifiedUser` enforces live state + enrolling tab re-mints `mfa: true` cookie: returns **`401`** immediately after enrollment and upon `ADMIN` grace expiry. |
| **`F-04` (`P2`)** | PG 18 test: `PasswordResetToken.invalidatedAt` remained **`null`** after admin `updateUser({ password })`. | `invalidate_user_auth_artifacts()` called in both single-facility and multi-facility `updateUser` branches: both open reset tokens and MFA challenges stamped `invalidatedAt` and rejected `401`. |
| **`F-05` (`P2`)** | Unit + PG 18 tests: `encryptTotpSecret` ignored `MFA_ENCRYPTION_KEYS` (`expected 1 to be 2`) and lacked AAD / dedicated `MFA_HMAC_KEY`. | Backwards-compatible `v1` read + `v2` HKDF-SHA256 AES-256-GCM AAD (`v2|keyVersion|userId|factorId`) + dedicated `MFA_HMAC_KEY` (zero fallback) + `MFA_HMAC_KEY_PREVIOUS` rotation + `MFA_ENCRYPTION_KEYS` keyring + `v1 -> v2` DB upgrade & `confirmMfaEnrollment` verified on PG 18. |
| **`F-06` (`P2`)** | Unit tests: `getJwtSecretKey()` only warned for 24-char `AUTH_SECRET` in prod; `hashPasswordResetToken()` silently fell back for 24-char `PASSWORD_RESET_HMAC_SECRET`. | Fail closed (`throw` / `503`) on `< 32`-char prod `AUTH_SECRET` (`.trim()`) and `< 32`-char `PASSWORD_RESET_HMAC_SECRET`. |
| **`F-08` (`P3`)** | Lock-order inversion across MFA/reset RPCs. | Deterministic `User -> PasswordResetToken -> MfaChallenge -> UserMfaFactor -> UserMfaRecoveryCode` across all auth/MFA/reset RPCs (incl. `begin_mfa_enrollment`); barrier race `disable_user_mfa` vs `verifyMfaLoginChallenge` yields zero `40P01` deadlocks. |
| **`F-09` (`P3`)** | `FACILITY_SWITCHED` committed before MFA `403` check; unmapped SQL errors; silent logout DB catch; no cookie clear on reset confirm. | `FACILITY_SWITCH_DENIED` logged before `403` (`0` `FACILITY_SWITCHED` rows verified on PG 18); `mapMfaSqlError` (incl. authenticated `get_pending_mfa_secret`); `[SESSION_REVOKE_ALERT]` on logout error; `clearSessionCookie()` on reset confirm. |
| **`F-10` quick wins** | `verifySessionToken` accepted `ver: 1.5`; `get_user_mfa_secret_for_disable` missed active joins; `?token=` stayed in URL. | `Number.isInteger(ver) && ver >= 1`, active joins added in migration `#32`, `window.history.replaceState` scrubbing (verified by `verify_track3_ui.py`), `p_challenge_id` documented, prod `https:` `APP_ORIGIN` enforced. |

### Independent Auditor Re-Verification Rulings (`5ef94688-64e9-4f3c-8466-0616e1a6ee8e`)
- **Round 1 caught:** `R-01` (`P1` deployment regression — migration `#32` omitted conditional `GRANT EXECUTE` to `hims_app` on dropped/recreated `load_session_user_context` and new RPCs `reserve_mfa_challenge_attempt` / `invalidate_user_auth_artifacts`), `R-02` (`P3` concurrent first-time `beginMfaEnrollment` AAD mismatch), and residual `PARTIAL` notes on `F-01`, `F-02`, `F-09`, and `R-03`. All fixed in place prior to committing Track 3.6.
- **Round 2 final delta rulings:** **`R-01`, `R-02`, `F-01`, `F-02`, `F-03`, `F-04`, `F-05`, `F-06`, `F-08`, and `F-09` — ALL `VERIFIED_CLOSED` (`0 P0`, `0 P1`, `0 P2` open).** `R-03` code items closed (only transient `debug.log` noted for removal before commit).
- **Remaining non-blocking `P3` backlog:** `F-07` (`emailKey` multi-IP accounting), `F-09` separate-tx audit inserts, `F-10.3/.4/.5/.6/.9`, and HTTP/edge-case test items from Section 4 (outside the newly added unit/PG/Playwright tests).
- **CI integration:** `tests/e2e/verify_track3_ui.py` (including `window.location.search === ''` assertion) and `MFA_HMAC_KEY` / `PG_STAGING_MFA_HMAC_KEY` added to `.github/workflows/ci.yml` and `.env.example`.

### Verification Totals (Post-Round-1 Fixes)
- **`typecheck` / `lint` / `build:webpack`:** exit `0` (`31/31` routes).
- **Vitest unit/integration (`task-14540`):** **`48/48` files, `228/228` tests PASS**.
- **PostgreSQL 18 UTC CI-parity (`task-14541`):** **`PG18_RUN_GREEN`** — `32/32` migrations, owner `24/24` (`116/116`), `hims_app` `2/2` (`8/8`), `verify:pg-objects` OK (`41` forced-RLS, `102` CHECK, `33` pinned functions, `13` triggers), `verify:privileges` OK (`29` `SECURITY DEFINER` helpers, `4` zero-grant auth/MFA tables), `verify:invariants` OK (`42` v2 hashes, `hwm=343`).
- **Playwright E2E (`task-14556`, `next start` under `hims_app`, PG 18 UTC):** **`ALL_THREE_PLAYWRIGHT_E2E_GREEN`** — `verify_browser_e2e.py` PASS (`UHID=HIMS-2026-00005`; prior run `task-14551` hit the intermittent Step 3C timing timeout once), `verify_hindi_responsive.py` PASS (`12/12`), `verify_track3_ui.py` PASS (incl. `window.location.search === ''` token-scrub check & `X-Expected-Facility-Id='fac_default'`), post-browser `verify:invariants` & `verify:privileges` OK (`29` `SECURITY DEFINER` helpers).
- **Secret scan:** `0` real secrets (all hits in `.github/workflows/ci.yml` are ephemeral CI-only localhost/dummy test placeholders).
- **Phase 18 isolation:** Zero Phase 18 / `ADR-032` files modified.
