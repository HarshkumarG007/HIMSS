# 01 — Executive Security Audit Report

**Target System:** HIMSS Portal (`HarshkumarG007/HIMSS`, commit `bd7b942`, branch `main`)  
**Live Deployment:** `https://himss-portal.vercel.app` (read-only health/header check only)  
**Isolated Test Environment:** Local Next.js `16.5.1` (`127.0.0.1:3197–3199`) backed by isolated Neon branch `audit-staging` (`br-wild-block-av7xfwnw`)  
**Audit Date:** 16 December 2026  

---

## 1. Executive Summary

HIMSS Portal implements a clean modular-monolith design (`Next.js` App Router, `TypeScript`, `Prisma 6`, `PostgreSQL`) with solid baseline engineering controls: integer-paise monetary storage, integer half-up tax math, `bcryptjs` hashing, `HttpOnly`/`SameSite=Lax` JWT session cookies verified against live DB `active` & `role` flags, three partial unique database indexes, twelve additive SQL `CHECK` constraints, `Cache-Control: no-store` API responses, and production-locked `reset-demo.ts` safeguards.

Empirical **Black-Box, White-Box, Grey-Box, and real-PostgreSQL Concurrency/Constraint Testing** across Stages A–C identified **seven `HIGH`-severity**, **four `MEDIUM`-severity**, and **one `LOW`-severity** findings (including two subtle runtime/domain defects `R-10` and `R-12` uncovered only under real-PostgreSQL stress and negative boundary testing).

**Current Approval Verdict (Pre-Stage D):**
- **Internal QA / Synthetic Evaluation:** Conditionally acceptable *(strictly synthetic data only)*.
- **Isolated Pilot / General Production / Enterprise Healthcare:** **BLOCKED** pending **Stage D Remediation** (`R-01`–`R-12`), regression testing, CI/CD gates, legal/DPO governance review, and live accessibility verification.

---

## 2. Highlighted Confirmed Findings (Reproduced Empirically)

1. **`R-01` (`HIGH` — Clinical Privacy & Horizontal Privilege Boundary):** Authenticated `DOCTOR` (`dr.sharma@hims.demo`) can enumerate all doctors' inpatient admissions (`GET /api/admissions`), read full admission/patient/bill details (`GET /api/admissions/[id]`), read hospital-wide inpatient dues (`/dashboard` & `/api/dashboard`), and view peer physicians' clinical consultations + patient financial bills (`GET /api/patients/[id]`).
2. **`R-10` (`HIGH` — Concurrency Error Handling Under Bed Burst):** Under an `8`-way parallel admission burst on `1` available bed, `6` requests behaved cleanly (`1`× `201`, `5`× `409`), while `2`× `500 INTERNAL_ERROR` occurred due to `20s` Prisma transaction expiry (`P2028`) waiting on queued `SELECT ... FOR UPDATE` row locks. Post-stress DB invariants remained `100%` consistent (`0` corrupt allocations).
3. **`R-12` (`HIGH` — Billing Discount Constraint Surfaced as `500`):** Submitting `discountPaise > subtotalPaise` on `PATCH /api/bills/[id]` failed with `500 INTERNAL_ERROR` instead of `422 DISCOUNT_EXCEEDS_SUBTOTAL` because `updateBillAdjustments()` wrote to PostgreSQL before invoking `calculateBillTotals()`, hitting our SQL `CHECK` constraint (`Bill_discount_bounds`) prior to domain validation.
4. **`R-02`, `R-03`, `R-04`, `R-05` (`HIGH` — Auth, Redirects & Dependencies):** Public `POST /api/auth/login` lacks rate throttling (`8/8` failed logins returned `401`, zero `429`), `/login?next=//evil.example.com` permits protocol-relative Open Redirect (`CWE-601`), logged-out JWT cookies remain replayable up to `12h` (`200 OK` on `/api/auth/me`), and `npm audit --omit=dev` flags `zod <4.6.6` (`GHSA-mrhx-c7xc-m3w5`) plus transitive Prisma config advisories.

---

## 3. Untested Controls & Scope Boundaries (`NOT TESTED`)

- **Browser Rendering / Contrast / Assistive Tech:** Chromium DevTools responsive & WCAG contrast DOM scans were not run (Chrome remote debugging unavailable).
- **Private Cloud Infrastructure:** Neon role IAM boundaries, PITR/backup restore speed, and private Vercel WAF/drain settings were not visible in workspace config.
- **Production Load Testing:** Prohibited against `https://himss-portal.vercel.app` and `production` Neon branch.

*Disclaimer: Technical assessment only; does not grant legal compliance certification under Indian DPDP Act 2023, IT Act 2000, or healthcare regulations.*
