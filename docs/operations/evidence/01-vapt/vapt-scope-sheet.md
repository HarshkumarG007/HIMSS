# Gate 1 — External VAPT Scope Sheet & Rules of Engagement

> **Cost to Prepare:** **₹0** — send this sheet to a **CERT-In empanelled** (or hospital-approved) penetration testing firm on Day 1 of a customer engagement for accurate fixed-fee scoping. **Never** run active scanning against `production` (`himss-portal.vercel.app`); test strictly against an isolated **staging environment** mirroring production proxy headers, WAF/Turnstile, and synthetic data only.

## 1. Engagement Metadata

| Field | Value |
|---|---|
| **Target Repo / Baseline Commit** | `HarshkumarG007/HIMSS` · `feature/e3-auth-security-hardening` @ `98ec0f0` (Draft PR `#4`; supersedes `fde536a` PR `#1`) |
| **Attack Surface Size** | **`83`** API route files · **`110`** HTTP handlers · **`26`** UI pages · **`41`** forced-RLS PostgreSQL `18` tables (`32` migrations) · **`29`** `SECURITY DEFINER` RPCs (`+2` zero-exec trigger fns) · **`3`** RBAC roles (`ADMIN`, `RECEPTION`, `DOCTOR`) + Kiosk Device Token + Cron Bearer + Public Guest |
| **Out of Scope** | Real patient PHI (none exists), DoS against third-party SaaS (Vercel/Neon/SMS carriers), Phase 18+ HIC code (not yet implemented; Draft PR `#2` is docs-only) |
| **Pass Criteria** | Signed report + retest certificate: **`0` open Critical**, **`0` open High**, every Medium fixed or risk-accepted in writing |
| **Status** | **`READY TO QUOTE — NO EXTERNAL VAPT EXECUTED YET (`BLOCKED`)`** |

---

## 2. Priority Threat-Model & Test Focus Areas

1. **Multi-Tenant Isolation & IDOR:** Cross-org/cross-facility access across all `41` forced-RLS tables, `FacilityMembership` checks, `DOCTOR` care-relationship enforcement (`CANCELLED` exclusion), `X-Expected-Facility-Id` header enforcement (`409 FACILITY_CONTEXT_CHANGED`), same-org multi-facility `updateUser` (`E-M06`).
2. **Database Privilege & `SECURITY DEFINER` RPCs:** Verify `hims_app` (`NOBYPASSRLS`) cannot mutate append-only tables (`42501`), read `_prisma_migrations`, or read/write the `4` zero-grant deny-all auth/MFA tables (`UserMfaFactor`, `UserMfaRecoveryCode`, `MfaChallenge`, `PasswordResetToken`) directly; test all **`29`** `SECURITY DEFINER` helpers (incl. `reserve_mfa_challenge_attempt`, `invalidate_user_auth_artifacts`, `create_user_with_membership`, `list_user_facilities`, `resolve_queue_token_by_code`, `resolve_kiosk_device`, `lookup_user_for_login`, `load_session_user_context`, `user_has_other_org_membership`, `user_has_other_facility_membership`).
3. **Authentication, TOTP MFA, Password Reset, OTP, Sessions & CSRF:** HS256 `__Host-hims_session` cookie flags/signing/revocation (`sessionVersion`), login lockout & timing equalization, mandatory `ADMIN` MFA grace enforcement, `reserve_mfa_challenge_attempt()` concurrent 5-attempt cap (`F-01`), `v2` AAD-bound AES-256-GCM + HKDF-SHA256 + dedicated `MFA_HMAC_KEY` keyring rotation, pre-MFA & post-disable cookie invalidation (`F-03`), TOTP step replay blocking, single-use hashed recovery codes, password-reset enumeration resistance (`503` fail-closed + `after()` async dispatch, reset never disables MFA), DB-backed OTP replay/parallel-cap (`E-L03`), `Origin`/`Sec-Fetch-Site` CSRF enforcement, `switch-facility` version race, open-redirect handling on `/login?next=`.
4. **Public & Kiosk Attack Surfaces:** `/kiosk`, `/book`, `/display/[facilityCode]`, `/queue/[code]`, `/api/public/guest/otp`, `/api/public/guest/book`, `/api/kiosk/*` — rate-limit bypass via proxy IP headers (`TRUST_PROXY_PLATFORM`/`TRUSTED_IP_HEADER`), guest booking cap bypass, kiosk device token guessing/revocation, code enumeration.
5. **Financial & Concurrency Logic:** `bills/*`, integer-paise overflow (`422`), `(billId, idempotencyKey)` replay vs payload-mismatch, `REFUND` authorization (`ADMIN` only), `NO_CHARGE` & credit guards, double-cancellation / waitlist-offer races.
6. **Clinical Safety Controls (Security Angle):** Signed consultation immutability, `ALLERGY_ACK_STALE_OR_MISMATCH` digest replay, `PATIENT_MERGED` write blocking across services, `ADMIN`-only `unmerge`.
7. **HTTP Headers, CSP, Secrets & Supply Chain:** Per-request CSP nonce (`script-src`/`style-src` `'strict-dynamic'`), `HSTS`/`COOP`/`CORP`/`XFO`/`nosniff`, client-bundle secret leakage, `audit-allowlist.json` (`effect <=3.22.0` dev-only CLI advisory until `2027-03-31`), `4 KB`/`64 KB` body caps.
8. **Cron & Export Endpoints:** `/api/cron/waitlist-expire` constant-time `CRON_SECRET` check, `/api/audit-logs/export` `limit` ceiling & pagination integrity.

---

## 3. Complete UI Page Inventory (`26` Pages)

| Area | Pages |
|---|---|
| **Public / Unauthenticated** | `/`, `/login`, `/forgot-password`, `/reset-password`, `/book`, `/display/[facilityCode]`, `/queue/[code]` |
| **Kiosk Device Mode** | `/kiosk` |
| **Authenticated Staff (`ADMIN`/`RECEPTION`/`DOCTOR`)** | `/dashboard`, `/patients`, `/patients/[id]`, `/appointments`, `/queue`, `/waitlist`, `/consultations`, `/doctors`, `/scheduling`, `/wards`, `/admissions`, `/billing`, `/billing/[id]`, `/discharges`, `/reports`, `/users`, `/audit-logs`, `/settings/security` |

---

## 4. Complete API Inventory (`83` Route Files / `110` HTTP Handlers)

*Baseline `fde536a` (`76` files / `103` handlers) verified against `tests/integration/authz-matrix.test.ts`; `+7` Track 3.6 routes verified directly via `git ls-tree` / `git grep` at `98ec0f0`.*

### 4.1 Public, Health, Catch-All, Cron & Kiosk Device (`21` Handlers)

| Endpoint | Method(s) | Auth / Access Mechanism |
|---|---|---|
| `/api/[...catchall]` | `GET, POST, PUT, PATCH, DELETE` | `PUBLIC` (JSON `404` catch-all) |
| `/api/health` | `GET` | `PUBLIC` (minimal DB state) |
| `/api/auth/login` | `POST` | `PUBLIC` (rate-limited, timing-equalized) |
| `/api/auth/logout` | `POST` | `PUBLIC` |
| `/api/public/slots` | `GET` | `PUBLIC` |
| `/api/public/display/[facilityCode]` | `GET` | `PUBLIC` (zero PHI) |
| `/api/public/queue/[code]` | `GET` | `PUBLIC` (opaque tracking code) |
| `/api/public/queue/[code]/cancel` | `POST` | `PUBLIC` (opaque tracking code) |
| `/api/public/guest/otp` | `POST` | `PUBLIC` (rate-limited, OTP challenge) |
| `/api/public/guest/book` | `POST` | `PUBLIC` (atomic OTP consume + cap) |
| `/api/kiosk/slots` | `GET` | `KIOSK_DEVICE` (hashed token) |
| `/api/kiosk/book` | `POST` | `KIOSK_DEVICE` (hashed token) |
| `/api/kiosk/check-in` | `POST` | `KIOSK_DEVICE` (hashed token) |
| `/api/cron/waitlist-expire` | `GET, POST` | `CRON_SECRET` (`Authorization: Bearer`) |

### 4.2 Authenticated Session (`3` Handlers)

| Endpoint | Method(s) | Auth / Access |
|---|---|---|
| `/api/auth/me` | `GET` | `AUTH` |
| `/api/auth/facilities` | `GET` | `AUTH` |
| `/api/auth/switch-facility` | `POST` | `AUTH` (`sessionVersion` check) |

### 4.3 RBAC-Protected Staff Endpoints (`79` Handlers)

| Endpoint | Method(s) | Required Permission(s) |
|---|---|---|
| `/api/dashboard` | `GET` | `dashboard:read` |
| `/api/reports/overview` | `GET` | `reports:read` |
| `/api/users` | `GET, POST` | `users:manage` (`ADMIN`) |
| `/api/users/[id]` | `PATCH` | `users:manage` (`ADMIN`) |
| `/api/doctors` | `GET, POST` | `doctors:read` / `doctors:manage` |
| `/api/doctors/[id]` | `PATCH` | `doctors:manage` |
| `/api/patients` | `GET, POST` | `patients:read` / `patients:write` |
| `/api/patients/[id]` | `GET, PATCH` | `patients:read` / `patients:write` |
| `/api/patients/[id]/360` | `GET` | `patients:read` (+ `DOCTOR` care-relation) |
| `/api/patients/[id]/allergies` | `GET, POST` | `consultations:read` / `allergies:write` |
| `/api/patients/[id]/allergies/[allergyId]` | `PATCH` | `allergies:write` |
| `/api/patients/[id]/vitals` | `GET, POST` | `patients:read` / `vitals:write` |
| `/api/patients/merge` | `POST` | `patients:merge` (`ADMIN`) |
| `/api/patients/unmerge` | `POST` | `patients:merge` (`ADMIN`) |
| `/api/notifications/consent` | `GET, POST` | `patients:write` |
| `/api/appointments` | `GET, POST` | `appointments:read` / `appointments:write` |
| `/api/appointments/[id]` | `GET` | `appointments:read` |
| `/api/appointments/[id]/status` | `PATCH` | `appointments:status_own` |
| `/api/consultations` | `GET, POST` | `consultations:read` / `consultations:write` |
| `/api/consultations/[id]/amendments` | `POST` | `consultations:amend` (`DOCTOR`) |
| `/api/scheduling/departments` | `GET` | `schedules:read` |
| `/api/scheduling/rooms` | `GET, POST` | `schedules:read` / `schedules:manage` |
| `/api/scheduling/resources` | `GET, POST` | `schedules:read` / `schedules:manage` |
| `/api/scheduling/policies` | `GET, POST` | `schedules:read` / `schedules:manage` |
| `/api/scheduling/templates` | `GET, POST` | `schedules:read` / `schedules:manage` |
| `/api/scheduling/templates/[id]` | `PATCH` | `schedules:manage` |
| `/api/scheduling/exceptions` | `GET, POST` | `schedules:read` / `schedules:manage` |
| `/api/scheduling/slots` | `GET` | `schedules:read` |
| `/api/scheduling/slots/[id]` | `PATCH` | `schedules:manage` |
| `/api/scheduling/generate` | `POST` | `schedules:manage` |
| `/api/scheduling/announcement` | `PATCH` | `schedules:manage` |
| `/api/kiosks` | `GET, POST` | `schedules:read` / `kiosks:manage` |
| `/api/kiosks/[id]/revoke` | `POST` | `kiosks:manage` |
| `/api/tokens/issue` | `POST` | `appointments:write` |
| `/api/tokens/[id]/check-in` | `POST` | `queue:operate` |
| `/api/tokens/[id]/transition` | `POST` | `queue:operate` |
| `/api/queue/sessions` | `GET` | `queue:read` |
| `/api/queue/sessions/[id]` | `GET` | `queue:read` |
| `/api/queue/sessions/[id]/call-next` | `POST` | `queue:operate` |
| `/api/waitlist` | `GET, POST` | `waitlist:manage` |
| `/api/waitlist/health` | `GET` | `waitlist:manage` |
| `/api/waitlist/offer` | `POST` | `waitlist:manage` |
| `/api/waitlist/expire` | `POST` | `waitlist:manage` |
| `/api/waitlist/[id]/accept` | `POST` | `waitlist:manage` |
| `/api/waitlist/[id]/cancel` | `POST` | `waitlist:manage` |
| `/api/wards` | `GET, POST` | `wards:read` / `wards:manage` |
| `/api/beds` | `POST` | `wards:manage` |
| `/api/beds/[id]` | `PATCH` | `beds:status_manage` |
| `/api/admissions` | `GET, POST` | `admissions:read` / `admissions:write` |
| `/api/admissions/[id]` | `GET` | `admissions:read` |
| `/api/bills` | `GET, POST` | `billing:read` / `billing:write` |
| `/api/bills/[id]` | `GET, PATCH` | `billing:read` / `billing:write` |
| `/api/bills/[id]/items` | `POST` | `billing:write` |
| `/api/bills/[id]/items/[itemId]` | `PATCH, DELETE` | `billing:write` |
| `/api/bills/[id]/payments` | `POST` | `payments:record` |
| `/api/bills/[id]/refunds` | `POST` | `payments:refund` (`ADMIN`) |
| `/api/discharges` | `GET, POST` | `discharge:process` |
| `/api/audit-logs` | `GET` | `audit:read` (`ADMIN`) |
| `/api/audit-logs/export` | `GET` | `audit:read` (`ADMIN`) |

### 4.4 Track 3.6 MFA & Password-Reset Delta (`7` Handlers, Added in Draft PR `#4` @ `98ec0f0`)

| Endpoint | Method(s) | Auth / Access Mechanism |
|---|---|---|
| `/api/auth/mfa/status` | `GET` | `AUTH` (non-secret status only) |
| `/api/auth/mfa/enroll` | `POST` | `AUTH` or `ENROLL_REQUIRED` challenge bearer (`v2` AAD-bound AES-256-GCM) |
| `/api/auth/mfa/verify-enrollment` | `POST` | `AUTH` or `ENROLL_REQUIRED` challenge bearer (rotates `sessionVersion`) |
| `/api/auth/mfa/challenge` | `POST` | `PUBLIC` (`LOGIN_MFA` bearer + atomic 5-attempt reservation) |
| `/api/auth/mfa/disable` | `POST` | `AUTH` (password + TOTP/recovery code + `sessionVersion` bump) |
| `/api/auth/password-reset/request` | `POST` | `PUBLIC` (rate-limited, uniform `503` when unconfigured, `after()` async dispatch) |
| `/api/auth/password-reset/confirm` | `POST` | `PUBLIC` (single-use token hash; revokes sessions, preserves MFA) |

*(Exact total verified at `98ec0f0` = `83` route files / `110` exported HTTP handlers.)*

---

## 5. Staging Test Accounts & Required Deliverables

- Provision **`1` `ADMIN`, `1` `RECEPTION`, `2` `DOCTOR` accounts** across **`2` orgs × `2` facilities** (`synthetic` records only), **`1` active `KioskDevice` token**, and **`1` dedicated staging `CRON_SECRET`**.
- **Required Deliverables:** (1) Executive summary, (2) CVSS v3.1/v4.0 findings tracker (`CSV`), (3) PoC reproduction steps (redacted), (4) **Retest certificate** confirming `0` Critical / `0` High after fixes.
