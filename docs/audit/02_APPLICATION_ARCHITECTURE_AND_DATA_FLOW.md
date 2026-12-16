# 02 — Application Architecture & Data Flow

**Verified State:** Baseline `bd7b942` -> Remediated across commits `ca2a423`, `fa63d00`, `67ad5fd` (`main` @ `bd14669`+)

---

## 1. Repository & Layer Architecture

| Layer | Paths Observed | Responsibilities |
|---|---|---|
| **Edge Proxy Gate** | [src/proxy.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/proxy.ts) | Intercepts page requests (redirects unauthenticated `/dashboard..` to `/login?next=...`) and mutating `/api/*` (`POST`/`PUT`/`PATCH`/`DELETE`) enforcing `Origin`, `Sec-Fetch-Site: cross-site`, and `Referer` same-origin checks |
| **App Router UI** | `src/app/(auth)/login/`, `src/app/(dashboard)/*` (`14` routes + `loading.tsx`), `src/components/*` (`7` shared components) | Role-aware navigation (`AppShell`), doctor-isolated views, `getSafePostLoginPath` open-redirect sanitizer, `BedPickerBoard`, `JourneyRail`, `StatusBadge`, `ConfirmModal`, `SkeletonTable`, `htmlFor`/`role="alert"` a11y |
| **API Route Handlers** | `src/app/api/**` (`28` route files / `38` handlers) | Parse JSON, invoke `requireAuth`/`requireRole`, run Zod `4.6.7` `.strict()` schemas, clamp pagination (`limit <= 100`), delegate to `src/services/*`, emit `Cache-Control: no-store` JSON |
| **Domain Services** | `src/services/*` (`9` services) | Transactional workflow rules, strict doctor patient/admission/consultation/billing isolation, status machines, single-source-of-truth billing recomputation, row locking (`db-locks.ts`), `AuditLog` event capture |
| **Validation & Security Helpers** | `src/validators/*` (`9` modules), `src/lib/*` (`16` helpers) | `.strict()` schemas, `jose` `8h` JWT (`iss`/`aud`/`ver` checks in `auth.ts`), PostgreSQL sliding-window `rate-limit.ts`, `redirect.ts`, `bcryptjs` (`password.ts`), `ROLE_PERMISSIONS` (`rbac.ts`), `rupeesToPaise` (`money.ts`), `assertSafeDemoReset` (`db-safety.ts`) |
| **Persistence** | `prisma/schema.prisma`, `prisma/migrations/*` (`3` SQL migrations) | PostgreSQL 18 on Neon (`production` + isolated `audit-staging`), `3` partial unique indexes, `12` financial/discharge `CHECK` constraints, `User.sessionVersion`, `LoginAttempt`, `trg_audit_log_immutable` trigger |
| **CI/CD & AI/ML** | [.github/workflows/ci.yml](file:///c:/Users/Lenovo/Downloads/HIMSS/.github/workflows/ci.yml) | Typecheck, ESLint, Vitest (`12` files / `71` tests), `next build`, critical/high dependency audit; **0 AI/ML integrations or LLM calls exist** |

---

## 2. End-to-End Request & Trust Boundary Flow

```text
[Browser Client / REST Client]
      |
      | HTTPS + Cookie: hims_session (HttpOnly, SameSite=Lax, prod Secure, 8h TTL)
      | + CSP (frame-ancestors 'none'), XFO: DENY, HSTS, nosniff
      v
[TB-1: src/proxy.ts]
  - Page routes -> verifySessionToken() (HS256 + iss/aud checks; DB sessionVersion verified in Server Layout)
  - Mutating /api/* -> enforces Origin host match AND rejects Sec-Fetch-Site=cross-site / mismatched Referer (403)
      |
      v
[TB-2: src/app/api/** (38 Handlers) & src/app/(dashboard)/layout.tsx]
  - requireAuth() / requireRole([...]) -> getCurrentUser() verifies JWT + DB { active, role, sessionVersion, doctorId }
  - Parses body via Zod 4.6.7 .strict() schema + parseListPagination (limit <= 100)
  - Calls src/services/* inside withTransaction(maxWait: 10s, timeout: 20s)
      |
      v
[TB-3: Neon PostgreSQL (TLS)]
  - db-locks.ts SELECT ... FOR UPDATE (Bill -> Admission -> Bed) + lockBedNowait (NOWAIT / 55P03) + single CAS
  - Partial unique indexes (uniq_doctor_active_appointment_slot, uniq_active_admission_bed, uniq_active_admission_patient)
  - CHECK constraints (BillItem, Bill, Payment, Discharge) + trg_audit_log_immutable trigger
```

---

## 3. Sensitive Data Flows (Post-Stage D Remediation)

1. **Auth & Session Lifecycle (`R-02`, `R-03`, `R-04` Fixed):**
   - `login/route.ts` enforces PostgreSQL `LoginAttempt` throttling (`429 Retry-After: 300` after `5` bad attempts per IP+email) and logs `LOGIN_FAILED` / `LOGIN_FAILED_DISABLED` / `LOGIN_SUCCEEDED` to `AuditLog`.
   - `logout/route.ts` and `user-service.ts` increment `User.sessionVersion`, immediately invalidating copied session JWTs (`401` replay verified on `audit-staging`).
   - `login/page.tsx` uses `getSafePostLoginPath` (`src/lib/redirect.ts`) rejecting `//`, `/\`, and `/api/*`.
2. **Clinical Data Isolation (`R-01` Fixed):**
   - `DOCTOR` access is restricted end-to-end across `/api/patients`, `/api/patients/[id]`, `/api/appointments`, `/api/consultations`, `/api/admissions`, `/api/admissions/[id]`, `/api/wards`, and `/api/dashboard` (plus SSR/client pages) to own cared-for patients only, stripping peer clinicians' notes and all financial bills/payments.
3. **Financial Ledger Flow (`R-10`, `R-11`, `R-12` Fixed):**
   - `createAdmission` pre-checks availability, uses `lockBedNowait` + single CAS update, and maps contention cleanly to `409 BED_NOT_AVAILABLE` (`0` `500`s under 8-way parallel bursts).
   - `updateBillAdjustments` delegates directly to `recalculateBillInTx`, pre-validating `discountPaise <= subtotalPaise` (`422 DISCOUNT_EXCEEDS_SUBTOTAL`).
   - `normalizeCanonicalPhone` normalizes `+91`/`0` prefixes (`409 DUPLICATE_PATIENT`).
