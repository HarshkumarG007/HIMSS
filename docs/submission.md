# HIMSS Portal — Live Walkthrough & Verification Guide

> **Disclaimer:** This showcase uses **synthetic demo data only** (`@hims.demo` accounts and fictional patient records). Never enter real PHI/PII or use for clinical decisions.

## Live Links & Author
- **Author:** Harsh Kumar Gupta ([HARSH-LAB](https://harsh-lab-one.vercel.app/) | [LinkedIn](https://www.linkedin.com/in/harshkumarg/) | [GitHub](https://github.com/HarshkumarG007) | [Credly](https://www.credly.com/users/harshkumarg) | [IBM Credly](https://www.credly.com/users/harsh-kumar-gupta.03963a54/badges/credly))
- **GitHub Repository:** https://github.com/HarshkumarG007/HIMSS
- **Live Frontend URL:** https://himss-portal.vercel.app
- **Backend / API Base URL:** https://himss-portal.vercel.app/api *(modular monolith; `/api/health`, `/api/patients`, etc.)*
- **API Documentation:**
  - Endpoint reference: [docs/api.md](api.md)
  - OpenAPI 3.0 spec: [docs/openapi.yaml](openapi.yaml)
  - Postman collection: [docs/postman_collection.json](postman_collection.json)
  - Automated walkthrough video (`1m54s`, `1280×800` H.264, embedded English chapter subtitles): [docs/walkthrough/himss-demo-walkthrough.mp4](walkthrough/himss-demo-walkthrough.mp4) · [`.srt` subtitles](walkthrough/himss-demo-walkthrough.srt)
  - Enterprise readiness checklist: [docs/compliance/ENTERPRISE_READINESS_CHECKLIST.md](compliance/ENTERPRISE_READINESS_CHECKLIST.md)

## Demo Credentials (Synthetic Data Only)
| Role | Email | Password |
| :--- | :--- | :--- |
| **Admin** | `admin@hims.demo` | `Admin@1234` |
| **Reception** | `reception@hims.demo` | `Reception@1234` |
| **Doctor** | `dr.sharma@hims.demo` | `Doctor@1234` |
| **Doctor 2** | `dr.iyer@hims.demo` | `Doctor@1234` |

---

## Interactive Walkthrough Script (10 Key Screens)
1. **Login (`/login`):** Sign in as `reception@hims.demo` (observe role-aware navigation & backend RBAC).
2. **Patient Registration (`/patients`):** Create a new synthetic patient -> highlight auto-generated unique UHID (`HIMS-YYYY-NNNNN`).
3. **Appointment Booking (`/appointments`):** Pick a free 30-min IST slot with `Dr. Aarav Sharma` -> observe booked slots visually greyed out and `409` rejection on duplicate slot requests.
4. **Doctor Consultation (`/consultations`):** Switch to `dr.sharma@hims.demo` -> record symptoms, diagnosis, notes, advice, and prescription items -> appointment updates to `COMPLETED` and locks consultation against overwrites; Reception sees redacted status only.
5. **IPD Admission (`/admissions`):** Switch back to `reception@hims.demo` -> admit patient with attending doctor & reason (auto-creates primary `Bill`).
6. **Bed Allocation (`/wards` & `/admissions`):** Allocate an `AVAILABLE` bed -> bed turns `OCCUPIED` and is protected by PostgreSQL partial unique index + compare-and-set locking.
7. **Itemized Billing (`/billing/[id]`):** Open the auto-created admission bill -> click **Pre-fill Bed Stay** (auto-computes stay days × bed rate) and pick a **Quick-pick rate** -> observe subtotal, discount/tax, grand total, and balance in INR (`₹`, stored in integer paise).
8. **Discharge Validation (`/discharges`):** Attempt discharge while dues remain -> observe `Discharge Gate: BLOCKED` banner and backend `409` rejection (plus audited `ADMIN` override path).
9. **Payment Settlement (`/billing/[id]`):** Record payment (`UPI` with transaction reference) -> status updates to `PAID` and balance becomes `₹0.00`.
10. **Discharge Completion & Bed Release (`/discharges` & `/patients/[id]`):** Finalize discharge -> admission becomes `DISCHARGED`, bed returns to `AVAILABLE`, and Patient Profile displays the complete timeline.

---

## Automated Verification Commands
- Unit & mocked integration suite: `npm test` (`28` files, `145` tests — `fast-check` integer-paise & `NO_CHARGE`-with-payments properties, `47`-handler `authz-matrix` parity + red-test, `PaymentKind` / `derivePaymentCreditSummary`, atomic `reserveLoginAttempt`, Sprint 1 single-IP DoS / proxy-header / `enforceActorRateLimit` / dummy-bcrypt / JSON-`404` catchall / streamed `413` body-cap / fail-closed `AuditExport` / strict pagination checks, `90`-day appointment horizon, RBAC, `__Host-` cookie protocol resolution, middleware trace isolation, expiring `audit:deps` allowlist, per-year sequence checks, driver-adapter URL/P2002 helpers, concurrency mocks, isolation, session/rate-limit, payment idempotency, P2028 timeout recovery, DB security/connectivity alerts, `computeDbAuditRecordHash` / `verifyPageSet` / Zod cursor / `reltuples` decoupled `AuditExport` + `BigInt` projection + UI `verificationCommand` checks, perf-lab quantile math, frontend client, DTO/pagination & accessibility gates)
- Real PostgreSQL concurrency & security suite: `npm run test:pg` (`8` suites, `51` tests against direct Postgres — `CC-01` (`2..89d` horizon) .. `CC-04`, Increment 2 `PaymentKind` refunds / `reserveLoginAttempt` 20-way race / `AuditLog` hash-chain trigger parity, Sprint 1 single-IP global lockout isolation & `enforceActorRateLimit` atomic burst, Batch 1 `AuditExport` `verifyPageSet`/idempotency/cursors, `25P02`-free `ON CONFLICT` collisions, `NO_BILL_ITEMS` & `CREDIT_BALANCE_REQUIRES_REFUND` financial guards, `40`-concurrent per-year UHID burst + sequence headroom guard, `5/5`-streak payment idempotency/timeout-lock/rollback retry, three-role PostgreSQL privilege separation (`AuditLog` + `AuditExport` reader grant; `0` `AuditChainState` grants) & trigger enforcement, `hims_audit_reader` export & offline `--prev-manifest` + `--require-signature` verification, NFKC advisory locks, atomic login throttling, DTO projections & triggers)
- PostgreSQL DDL object verifier: `npm run verify:pg-objects` (`3` partial unique indexes, `2` payment idempotency/kind indexes, `11` security/identity/query indexes, `19` `CHECK` constraints, `21` sequences + `>1yr` headroom check, `4` `SECURITY DEFINER` helpers, `3` `AuditLog` triggers & `AuditExport`/`AuditChainState` grant checks)
- Browser E2E, responsive & WCAG suite: `npm run test:e2e:browser` ([tests/e2e/verify_browser_e2e.py](../tests/e2e/verify_browser_e2e.py) — Chromium E2E across `ADMIN`/`RECEPTION`/`DOCTOR` flows, `PaymentKind` refund UI, `375px`/`768px`/`1280px` zero-overflow, mobile drawer, WCAG contrast/labels/Tab/`Escape`, WebCrypto audit export verify, zero `5xx`/console errors)
- Database & financial invariant audit: `npm run verify:invariants` *(recomputes bills & verifies DB `AuditLog` SHA-256 trigger hash chain)* · Staging `5k` audit export scale check: `npm run verify:audit-scale` · Codified cutover ritual: `scripts/cutover.sh`
- Live E2E clinical workflow + security suite: `BASE_URL=https://himss-portal.vercel.app npm run verify:e2e` *(runs against synthetic target DB)*
- GitHub Actions CI (`verify` + `pg-verify` on `mirror.gcr.io/library/postgres:18` + `browser-verify` Playwright Chromium against `hims_app` + `main` `release` + nightly `pg-staging`): TypeScript, ESLint, `145` Vitest tests, Next build, failing-closed `audit:deps` expiring allowlist gate, clean migrations (`16`), `prisma migrate diff`, `verify:pg-objects`, `verify:privileges`, seed, `2x` consecutive `51`-test PG runs, Chromium E2E suite, `audit:verify:exports`, signed/unsigned audit export verification, and `verify:invariants` · Detailed log: [VERIFICATION.md](VERIFICATION.md)
- Live Production Chrome & Screenshot Gallery (`docs/screenshots/01..07_*.png`): `22` Chrome checks across `11` routes (`1280px` & `375px`) with `0` console errors, `0` page errors, `0` overflows, and `0` `/api/auth/me` polling calls (`docs/audit/14_GATE4_BROWSER_WCAG_DEPENDENCY_AND_RELEASE_READINESS.md`)

---

## Timed 4-Minute Video Recording Script (`0:00` – `4:00`)

Record at `1920×1080` or `1280×800` in an incognito Chrome window pointed at **`https://himss-portal.vercel.app`**:

| Timestamp | Screen / Action | Concise Talking Point (Why It Matters Architecturally) |
| :--- | :--- | :--- |
| **`0:00–0:25`** | `/login` -> click **Fill Reception** -> Sign In | Introduce HIMSS Portal as a Next.js 16 + Prisma + Neon PostgreSQL modular monolith enforcing clinical/financial invariants in PostgreSQL, not just UI state. |
| **`0:25–0:55`** | `/patients` -> Register new synthetic patient | Show auto-generated `HIMS-YYYY-NNNNN` UHID (`next_uhid_seq(year)` lock-free per-year sequence), plus NFKC + `+91`/`0` `pg_advisory_xact_lock` preventing concurrent duplicates while permitting shared family numbers. |
| **`0:55–1:25`** | `/appointments` -> Pick 30-min IST slot -> book | Highlight explicit `Asia/Kolkata` slotting and PostgreSQL partial unique index (`uniq_doctor_active_appointment_slot`) rejecting double-bookings (`409`). |
| **`1:25–2:00`** | Sign Out -> **Fill Doctor** (`dr.sharma@hims.demo`) -> `/consultations` | Show strict RBAC (`DOCTOR` cannot open `/billing` or `/users`), save & lock consultation/prescription (`CONSULTATION_LOCKED` on edits), and note `Reception` sees only redacted consultation metadata. |
| **`2:00–2:35`** | Switch to **Reception** -> `/admissions` -> pick `AVAILABLE` bed on `BedPickerBoard` | Show transaction-safe `SELECT ... FOR UPDATE NOWAIT` + compare-and-set bed allocation (`AVAILABLE -> OCCUPIED`), single-TX auto-bill creation, and 1-active-admission enforcement. |
| **`2:35–3:15`** | `/billing/[id]` -> Pre-fill Bed Stay + Quick-pick item -> test `/discharges` blocked -> pay via UPI & Admin Refund | Emphasize integer-paise math (zero float drift), half-up GST, `19` SQL `CHECK` constraints, retry-safe `Idempotency-Key` payment/refund deduplication, `PaymentKind.REFUND` append-only credit adjustments, `Discharge Gate: BLOCKED` (`409`), and settlement to `PAID` (`₹0.00`). |
| **`3:15–3:45`** | `/discharges` -> Finalize discharge -> `/patients/[id]` timeline | Complete discharge cleanly -> watch `Admission` flip to `DISCHARGED`, `Bed` release back to `AVAILABLE`, and the 6-stage `JourneyRail` complete end-to-end. |
| **`3:45–4:00`** | Sign in as **Admin** -> `/audit-logs` & closing | Show immutable DB hash-chained `AuditLog` (`trg_audit_log_immutable` + `trg_audit_log_seal_chain` trigger + `hims_app` role isolation + decoupled `AuditExport` tamper-evident hash-chain download & offline `Ed25519` CLI `--require-signature` verification) + summary of `196` automated tests (`145` Vitest + `51` real PostgreSQL concurrency/idempotency/privilege/security tests) + Playwright browser E2E CI (`browser-verify`), Sprint 1 security hardening (`ADR-027`), Rust-free Prisma 7, stepped Performance Lab, and GitHub CI. |

---

## Final Submission Cover Summary / Email Draft

```text
Subject: HIMSS Portal — Full-Stack Hospital Information Management System Submission (Harsh Kumar Gupta)

Hello [Reviewer / Hiring Team],

Please find my completed Hospital Information Management System (HIMSS Portal) submission below:

• Live Application: https://himss-portal.vercel.app
• GitHub Repository: https://github.com/HarshkumarG007/HIMSS
• Walkthrough Video (3–5 min): [INSERT_WALKTHROUGH_VIDEO_URL]
• Walkthrough & API Docs: docs/submission.md · docs/api.md · docs/openapi.yaml

Synthetic Demo Accounts (Synthetic Data Only — No Real PHI):
• Admin: admin@hims.demo / Admin@1234
• Reception: reception@hims.demo / Reception@1234
• Doctor 1: dr.sharma@hims.demo / Doctor@1234
• Doctor 2: dr.iyer@hims.demo / Doctor@1234

Key Engineering Highlights:
1. Database-Enforced Clinical Integrity: PostgreSQL partial unique indexes preventing appointment slot and active bed/patient double-allocation, FOR UPDATE NOWAIT compare-and-set locking, NFKC transaction advisory locks for canonical patient identity, and an immutable AuditLog trigger.
2. Exact INR Financial Accuracy & Payment Idempotency: Integer-paise storage across 19 SQL CHECK constraints, half-up integer tax division, single-TX recalculation, append-only PaymentKind (PAYMENT | REFUND) ledger with ADMIN-only refunds, scoped (billId, idempotencyKey) PostgreSQL deduplication with SHA-256 payload fingerprinting, and backend Discharge Gate enforcement (with explicit >=10-char audited Admin override).
3. Security, Privacy & Verification: Role-scoped APIs + centralized service-layer assertPermission(), minimal per-role SQL DTO projections, three-role PostgreSQL privilege separation (hims_app / hims_audit_reader / neondb_owner), SECURITY DEFINER AuditLog SHA-256 hash-chain trigger (AuditChainState + trg_audit_log_seal_chain), decoupled fail-closed AuditExport + offline Ed25519 signed verification, Rust-free Prisma 7 driver-adapter runtime (@prisma/adapter-pg), lock-free per-year Postgres sequences (4.5x lower p99 tail latency), ON CONFLICT 25P02-free recovery, protocol-gated __Host-hims_session HTTPS cookies, strict HSTS/COOP/CORP headers, streamed 4 KB / 64 KB JSON body caps, atomic Postgres reserveLoginAttempt pre-verification throttling with multi-IP global lockout defense & per-actor route throttling, dummy bcrypt timing equalization, sessionVersion token revocation, failing-closed audit:deps dependency allowlist, 196 automated tests (145 Vitest unit/integration incl. fast-check properties & 47-handler authz matrix + 51 unmocked PostgreSQL tests), Playwright Chromium E2E & WCAG CI verification (375/768/1280px), stepped Performance Laboratory (10->150 VUs, 0% 5xx), executed Neon PITR restore drills, and green GitHub Actions CI on PostgreSQL 18.

Thank you for reviewing the project!

Best regards,
Harsh Kumar Gupta
LinkedIn: https://www.linkedin.com/in/harshkumarg/
GitHub: https://github.com/HarshkumarG007
```
