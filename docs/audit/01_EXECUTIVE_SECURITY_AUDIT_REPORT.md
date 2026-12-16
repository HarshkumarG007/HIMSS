# 01 — Executive Security Audit Report

**Target System:** HIMSS Portal (`HarshkumarG007/HIMSS`, baseline `bd7b942`, Stage D remediations `ca2a423`, `fa63d00`, `67ad5fd` on branch `main`)  
**Live Deployment:** `https://himss-portal.vercel.app` (read-only health/header verification)  
**Isolated Test Environment:** Local Next.js `16.5.1` (`127.0.0.1:3196–3199`) backed by isolated Neon branch `audit-staging` (`br-wild-block-av7xfwnw`)  
**Audit Date:** 16 December 2026  

---

## 1. Executive Summary

HIMSS Portal implements a clean modular-monolith design (`Next.js` App Router, `TypeScript`, `Prisma 6`, `PostgreSQL`) with solid baseline engineering controls: integer-paise monetary storage, integer half-up tax math, `bcryptjs` hashing, `HttpOnly`/`SameSite=Lax` JWT session cookies verified against live DB `active`, `role`, and `sessionVersion` flags, three partial unique database indexes, twelve additive SQL `CHECK` constraints, `Cache-Control: no-store` API responses, and production-locked `reset-demo.ts` safeguards.

Empirical **Black-Box, White-Box, Grey-Box, and real-PostgreSQL Concurrency/Constraint Testing** across Stages A–C identified **seven `HIGH`-severity**, **four `MEDIUM`-severity**, and **one `LOW`-severity** findings (`R-01`–`R-12`). All findings were remediated incrementally in **Stage D (`ca2a423`, `fa63d00`, `67ad5fd`)**, covered by automated regression tests (`12` Vitest files, `71/71` passing including `accessibility.test.ts`), and verified end-to-end against isolated Neon `audit-staging` (`13/13` security/concurrency/invariant checks passing, `0` failures).

**Current Approval Verdict (Post-Stage D):**
- **Internal QA / Synthetic Evaluation MVP:** **APPROVED** *(strictly synthetic data only)*.
- **Isolated Pilot / Enterprise Production Deployment:** **CONDITIONALLY READY FOR APPLICATION LAYER** *(remaining non-code prerequisites: live Chrome/Chromium assistive-tech & contrast DOM audit, private cloud IAM/backup DR drill, and formal DPO/legal sign-off under DPDP Act 2023)*.

---

## 2. Remediated Findings Summary (`R-01`–`R-12` Verified on `audit-staging`)

1. **`R-01` (`RESOLVED`, Commit `ca2a423` — Clinical Privacy & Horizontal Privilege Boundary):** `DOCTOR` access is strictly scoped to assigned patients/admissions across `patients`, `admissions`, `wards`, and `dashboard` APIs and SSR/UI routes (`403` on uninvolved patients/admissions/bills; shared-patient profiles filter out peer clinicians' consultations/admissions and strip all financial billing/payment data).
2. **`R-10`, `R-11`, `R-12` (`RESOLVED`, Commit `fa63d00` — Concurrency, Billing & Duplicate Integrity):** `createAdmission` uses `lockBedNowait` (`NOWAIT` / `55P03`) + single CAS update + `P2028 -> 409` (`8`-way parallel bed race: `1`× `201`, `7`× `409`, `0`× `500`); `updateBillAdjustments` pre-validates subtotal (`discountPaise > subtotalPaise` -> `422 DISCOUNT_EXCEEDS_SUBTOTAL`); `normalizeCanonicalPhone` normalizes `+91`/`0` prefixes (`+91` vs bare 10-digit duplicate -> `409 DUPLICATE_PATIENT`).
3. **`R-02`, `R-03`, `R-04`, `R-06`, `R-07`, `R-08`, `R-09` (`RESOLVED`, Commit `67ad5fd` — Auth, CSRF, Immutable Audit, CI & A11y):**
   - `sessionVersion` server-side revocation on logout, password reset, role change, and deactivation (`8h` JWT TTL, `iss`/`aud` claims enforced; post-logout replay -> `401`).
   - PostgreSQL sliding-window login throttle (`LoginAttempt`, `5` failures / `10 min` -> `429 Retry-After: 300`, temporary `5 min` cooldown).
   - Strict `getSafePostLoginPath` open-redirect sanitizer (`//evil.example.com` -> `/dashboard`), `Sec-Fetch-Site: cross-site` & `Referer` CSRF guards in `src/proxy.ts` (`403`), and `Content-Security-Policy` (`frame-ancestors 'none'`) in `next.config.ts`.
   - PostgreSQL trigger `trg_audit_log_immutable` blocking `UPDATE`/`DELETE` on `"AuditLog"` (`hims.allow_audit_purge` restricted to single-tx local `reset-demo.ts`), expanded clinical/auth audit events (`LOGIN_*`, `CONSULTATION_COMPLETED`, `ADMISSION_CREATED`, `PAYMENT_RECORDED`), `rbac.ts` `appointments:status_own` parity, `limit <= 100` caps, `htmlFor`/skeleton/alert a11y fixes, and `.github/workflows/ci.yml`.
4. **`R-05` (`MITIGATED — Direct Runtime Fixed`, Commit `67ad5fd`):** `zod` upgraded to `4.6.7` (eliminating `GHSA-mrhx-c7xc-m3w5`); `0` `critical` runtime advisories remain. `4` `high` transitive advisories remain inside `@prisma/config@6.19.3` (`deepmerge-ts`, `effect` — Prisma CLI configuration packages linked via `@prisma/client`, unused in Next.js request handlers, pending Prisma 7 major upgrade window).

---

## 3. Untested Controls & Scope Boundaries (`NOT TESTED`)

- **Browser Rendering / Contrast / Assistive Tech:** Chromium DevTools responsive & WCAG contrast DOM scans were not run (Chrome remote debugging unavailable).
- **Private Cloud Infrastructure:** Neon role IAM boundaries, PITR/backup restore speed, and private Vercel WAF/drain settings were not visible in workspace config.
- **Production Load Testing:** Prohibited against `https://himss-portal.vercel.app` and `production` Neon branch.

*Disclaimer: Technical assessment only; does not grant legal compliance certification under Indian DPDP Act 2023, IT Act 2000, or healthcare regulations. No 100% security claim is made.*
