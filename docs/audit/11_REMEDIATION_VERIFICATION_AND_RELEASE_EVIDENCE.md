# 11 — Remediation, Verification & Release Evidence

**Audit Baseline Commit:** `bd7b942`  
**Isolated Verification Environment:** Neon `audit-staging` branch (`br-wild-block-av7xfwnw`) + local Next.js `16.5.1` (`127.0.0.1:3197–3199`)  
**Production Preservation Guarantee:** Production Neon branch (`br-snowy-mountain-avv99u0g`) and `https://himss-portal.vercel.app` were **never** modified, wiped, seeded, or load-tested during Stages A–C.

---

## 1. Stage A–C Pre-Remediation Verification Evidence (`bd7b942`)

| Command / Suite | Environment | Outcome | Verified Details |
|---|---|---|---|
| `npm run typecheck` | Local Workspace | **PASS** | `tsc --noEmit` (`0` errors) |
| `npm run lint` | Local Workspace | **PASS** | `eslint` (`0` errors) |
| `npx vitest run` | Local Workspace | **PASS** | `8` files, `55/55` tests passing (mocked Prisma in integration tests) |
| `npx prisma migrate status` | Neon `production` (read-only) | **PASS** | `2` migrations applied, schema up to date |
| `npm run verify:invariants` | Neon `production` (read-only) | **PASS** | `1` occupied bed == `1` active admission; `1` bill clean |
| `npm run build` | Local Workspace | **PASS** | `45` routes built cleanly |
| `npm audit --omit=dev` | Local Lockfile | **5 HIGH** | `zod` (`GHSA-mrhx-c7xc-m3w5`), `deepmerge-ts` (`GHSA-ggr8-5vv4-36mx`), `effect` (`GHSA-7589-6fvf-x4pw`) |
| Isolated Black/Grey-Box Suite (`task-1868`) | `audit-staging` (`br-wild-block-av7xfwnw`) | **CONFIRMED** | Reproduced `R-01` (doctor admission/patient/bill exposure), `R-02` (`8/8` `401`), `R-04` (logout cookie replay `200`), `R-06` (missing CSP & `Sec-Fetch-Site`), `R-07` (mutable SQL `AuditLog`), `R-08` (`rbac.ts` drift), `R-10` (`2`× `500` on 8-way bed burst) |
| Isolated `CC-02` Diagnostic (`task-1875`) | `audit-staging` (`br-wild-block-av7xfwnw`) | **CONFIRMED** | Captured exact Prisma `P2028` > `20000 ms` expiry trace on `2/8` requests |
| Isolated Stage B Suite (`task-1911`) | `audit-staging` (`br-wild-block-av7xfwnw`) | **CONFIRMED** | Confirmed `SB-02`, `SB-03`, `SB-05`, `SB-06` (`item` vs `discharge` race clean), `SB-07` invariants clean; discovered `R-11` (`+91` phone dup `201`) & `R-12` (`discount > subtotal` returned `500`) |

---

## 2. Stage D Remediation Commits & Verification Evidence

All Stage D remediations were delivered cleanly across isolated commits (`ca2a423`, `fa63d00`, `67ad5fd`) and verified on both local mocked Vitest suites and real PostgreSQL (`audit-staging`) before migrating `production`:

- [x] **Commit `ca2a423` (`R-01` Clinical Privacy & Horizontal Isolation):**
  - Scoped `DOCTOR` strictly to own attending admissions (`listAdmissions`, `getAdmissionById`, `listWardsWithBeds`, `dashboard-service.ts`), own cared-for patients (`listPatients`, `getPatientProfile`), stripped peer clinical notes and all billing/payment records from `DOCTOR` views/APIs (`403` on uninvolved patients/admissions/bills), and added `tests/integration/doctor-isolation.test.ts` (`4` tests).
- [x] **Commit `fa63d00` (`R-10`, `R-12`, `R-11` Concurrency, Billing & Duplicate Integrity):**
  - Added `lockBedNowait` (`NOWAIT` / `55P03`) + single CAS bed update + `P2028 -> 409` in `ward-admission-service.ts`; pre-validated `discountPaise > subtotalPaise` (`422 DISCOUNT_EXCEEDS_SUBTOTAL`) inside `recalculateBillInTx` + mapped `P2004 -> 422`; exported `normalizeCanonicalPhone` (`+91`/`0` Indian normalization); added `3` regression tests in `tests/integration/concurrency-locks.test.ts`.
- [x] **Commit `67ad5fd` (`R-02`–`R-09` Auth, CSRF, Immutable Audit, CI, Zod 4 & A11y):**
  - Added additive Prisma migration `20261216100000_auth_audit_security_hardening` (`User.sessionVersion`, `LoginAttempt`, `trg_audit_log_immutable` trigger enforcing append-only `AuditLog`), atomic single-tx `reset-demo.ts`, `getSafePostLoginPath` open-redirect guard, `Sec-Fetch-Site: cross-site` & `Referer` checks in `src/proxy.ts`, `Content-Security-Policy` in `next.config.ts`, `8h` JWT TTL + `iss`/`aud`/`ver` verification, expanded `AuditLog` events (`LOGIN_*`, `CONSULTATION_COMPLETED`, `ADMISSION_CREATED`, `PAYMENT_RECORDED`), `appointments:status_own` RBAC sync, `limit <= 100` list caps, `zod@4.6.7`, accessible labels/skeletons/alerts across pages, `.github/workflows/ci.yml`, `tests/unit/rate-limit.test.ts`, and `tests/unit/session-revocation.test.ts`.

### Post-Remediation Verification Matrix (Pre-Release Gate)

| Check / Suite | Environment | Outcome | Observed Result |
|---|---|---|---|
| `npm run typecheck` | Local (`67ad5fd`) | **PASS** | `tsc --noEmit` (`0` errors) |
| `npm run lint` | Local (`67ad5fd`) | **PASS** | `eslint` (`0` errors) |
| `npx vitest run` | Local (Stage D final) | **PASS** | `12` files, `71/71` tests passing (including `tests/unit/accessibility.test.ts` DOM/ARIA gate + mocked integration tests) |
| `npm run build` | Local (`67ad5fd`) | **PASS** | `45` routes built cleanly (`Next.js 16.5.1 Turbopack`) |
| `npm audit --omit=dev --audit-level=critical` | Local (`zod@4.6.7`) | **PASS** | `0` critical runtime advisories (`4 high` remain in `@prisma/config@6.19.3` transitive CLI deps; tracked in CI) |
| Isolated `reset-demo.ts` Guard + Atomic Restore (`task-2219`) | `audit-staging` (`br-wild-block-av7xfwnw`) | **PASS** | Aborted without `ALLOW_DEMO_RESET="true"`; atomic restore seeded cleanly (`users=4, doctors=4, wards=3, beds=10, patients=4, appointments=2, admissions=1, bills=1`) |
| Post-D3 Full Stage D Staging Suite (`task-2219`) | `audit-staging` (`br-wild-block-av7xfwnw`) | **PASS** | `13/13` checks passing (`checksFailed=0`, `78` HTTP requests, `p50=2872ms`, `p95=11925ms`): `R06` CSP/CSRF (`403`), `R02` rate limit (`429 Retry-After=300`), `R04` logout replay (`401`), `R01` uninvolved (`403`/`0`) + shared-patient filtering, `R12` `422`, `R10` `8`-way bed race (`201=1, 409=7, 5xx=0`), `CC03` pay race (`201=1, rej=4`), `CC04` discharge race (`201=1, 409=1`), `R07` SQL `UPDATE`/`DELETE` blocked by trigger, `DB03` invariants clean |
| `npx prisma migrate deploy` + `verify:invariants` (`task-2243`) | Neon `production` (`br-snowy-mountain-avv99u0g`) | **PASS** | Applied additive migration `20261216100000_auth_audit_security_hardening` with zero data loss; `INVARIANTS OK: 1 occupied bed(s) == 1 active admission(s); 1 bill(s) verified cleanly.` |

### Explicit Remaining Untested Controls

- **Live Browser Assistive Tech / WCAG Contrast DOM Audit:** Chrome remote debugging (`DevToolsActivePort`) was unavailable during audit execution; code-level labels/skeletons/alerts were added and compiled cleanly, while runtime contrast/screen-reader sweep remains pending live Chrome attach.
- **Private Cloud Infrastructure & Compliance Sign-Off:** Private Vercel/Neon IAM boundaries, backup restore RTO tests, and legal DPDP Act 2023 DPO review sit outside code verification scope.
