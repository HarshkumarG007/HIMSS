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

## 2. Stage D Remediation Plan & Acceptance Gates *(Pending Execution Next)*

Every finding (`R-01`–`R-12`) will be remediated in clean incremental commits and verified via re-running both Vitest AND the live `audit-staging` Black-Box, Grey-Box, and Concurrency suite before release:

- [ ] **Commit D1 (`R-01` Clinical Privacy & Horizontal Isolation — Priority #1):**
  - Scope `DOCTOR` strictly to own attending admissions (`listAdmissions`, `getAdmissionById`, `dashboard-service.ts`), own cared-for patients (`listPatients`, `getPatientProfile`), and strip peer clinical notes + all financial/billing data from `DOCTOR` responses across both `/api/*` and SSR `/dashboard/page.tsx`; replace `patient: true` with explicit DTO `select`s.
- [ ] **Commit D2 (`R-10`, `R-12`, `R-11` Concurrency, Billing & Duplicate Integrity):**
  - Replace queuing `FOR UPDATE` in `createAdmission` with non-blocking atomic CAS + `P2002`/`P2028` fast `409` error handling (`0` `500`s under 8-way bed burst); pre-validate `calculateBillTotals` inside `updateBillAdjustments` before `tx.bill.update` (`422 DISCOUNT_EXCEEDS_SUBTOTAL` instead of `500`); normalize Indian `+91`/`0` phone prefixes cleanly in `patient-service.ts`.
- [ ] **Commit D3 (`R-02`, `R-03`, `R-04`, `R-06`, `R-07`, `R-08`, `R-09` Auth, CSRF, Immutable Audit, CI & A11y):**
  - Additive Prisma migration adding `User.sessionVersion` (`ver`, `iss`, `aud` claims + increment on logout/password/role/status changes), `LoginAttempt` DB sliding-window throttling (`429 Retry-After`), and PostgreSQL `"AuditLog"` immutability trigger (with guarded `hims.allow_audit_purge` setting for local `reset-demo.ts` single-tx cleanup).
  - Fix `/login` open redirect (`/^\/(?![/\\])/`), add `Sec-Fetch-Site: cross-site` & `Referer` guard in `src/proxy.ts`, add `Content-Security-Policy` in `next.config.ts`, expand audit events (`LOGIN_FAILED`, `ADMISSION_CREATED`, `CONSULTATION_COMPLETED`, `PAYMENT_RECORDED`), align `ROLE_PERMISSIONS.DOCTOR`, bound list queries (`take`/`limit`), upgrade `zod` safely (`R-05`), bind `htmlFor` + skeletons, and add `.github/workflows/ci.yml`.
- [ ] **Final Release Verification Gate:**
  - Re-run `audit-staging` Black-Box / Grey-Box / Concurrency checks (`0` `FAIL`s, `0` unintended `FINDING`s), run `typecheck`, `lint`, `vitest`, `npm audit --omit=dev`, `npm run build`, deploy production only after additive `prisma migrate deploy` succeeds, verify live `https://himss-portal.vercel.app/api/health` & security headers, and record exact post-remediation evidence here.
