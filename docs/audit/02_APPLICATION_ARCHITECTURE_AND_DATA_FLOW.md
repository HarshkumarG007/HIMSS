# 02 — Application Architecture & Data Flow

**Verified Baseline:** `HEAD` (`bd7b942`)

---

## 1. Repository & Layer Architecture

| Layer | Paths Observed | Responsibilities |
|---|---|---|
| **Edge Proxy Gate** | [src/proxy.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/proxy.ts) | Intercepts page requests (redirects unauthenticated `/dashboard..` to `/login?next=...`) and mutating `/api/*` (`POST`/`PUT`/`PATCH`/`DELETE`) requests (`Origin` vs host check) |
| **App Router UI** | `src/app/(auth)/login/`, `src/app/(dashboard)/*` (`14` routes + `loading.tsx`), `src/components/*` (`7` shared components) | Role-aware navigation (`AppShell`), clinical forms, `BedPickerBoard`, `JourneyRail`, `StatusBadge`, `ConfirmModal`, `LoadingSkeleton` |
| **API Route Handlers** | `src/app/api/**` (`28` route files / `38` handlers) | Parse JSON, invoke `requireAuth`/`requireRole`, run Zod `.strict()` schemas, delegate to `src/services/*`, emit `Cache-Control: no-store` JSON |
| **Domain Services** | `src/services/*` (`9` services) | Transactional workflow rules, status machines, clinical privacy redaction, single-source-of-truth billing recomputation, row locking (`db-locks.ts`) |
| **Validation & Security Helpers** | `src/validators/*` (`9` modules), `src/lib/*` (`14` helpers) | `.strict()` request body validation, `jose` JWT auth (`auth.ts`), `bcryptjs` hashing (`password.ts`), `ROLE_PERMISSIONS` (`rbac.ts`), `rupeesToPaise` (`money.ts`), `assertSafeDemoReset` (`db-safety.ts`) |
| **Persistence** | `prisma/schema.prisma`, `prisma/migrations/*` (`2` SQL migrations) | PostgreSQL 18 on Neon (`production` + isolated `audit-staging`), `3` partial unique indexes, `12` SQL `CHECK` constraints |
| **CI/CD & AI/ML** | `.github/workflows/`: **None present** | Auto-deploy via Vercel Git integration; **0 AI/ML integrations or LLM calls exist** |

---

## 2. End-to-End Request & Trust Boundary Flow

```text
[Browser Client / REST Client]
      |
      | HTTPS + Cookie: hims_session (HttpOnly, SameSite=Lax, prod Secure)
      v
[TB-1: src/proxy.ts]
  - Page routes -> verifySessionToken() (signature/expiry only; DB check happens in Server Layout)
  - API routes  -> if Origin present, must match host/x-forwarded-host; MISSING Origin allowed
      |
      v
[TB-2: src/app/api/** (38 Handlers) & src/app/(dashboard)/layout.tsx]
  - Calls requireAuth() / requireRole([...]) -> getCurrentUser() verifies JWT + DB user { active, role, doctorId }
  - Parses body via Zod .strict() schema
  - Calls src/services/* inside withTransaction(maxWait: 10s, timeout: 20s)
      |
      v
[TB-3: Neon PostgreSQL (TLS)]
  - db-locks.ts SELECT ... FOR UPDATE (Bill -> Admission -> Bed)
  - Partial unique indexes (uniq_doctor_active_appointment_slot, uniq_active_admission_bed, uniq_active_admission_patient)
  - CHECK constraints (BillItem, Bill, Payment, Discharge)
```

---

## 3. Sensitive Data Flows & Architectural Weaknesses Found

1. **Auth Flow ([login/route.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/app/api/auth/login/route.ts), [login/page.tsx](file:///c:/Users/Lenovo/Downloads/HIMSS/src/app/(auth)/login/page.tsx), [auth.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/lib/auth.ts)):**
   - Verified `passwordHash` is selected solely during login check and stripped before serialization (`0` leaks found).
   - **Observed Weaknesses:** Missing login rate limit (`R-02`), unsafe `nextPath.startsWith("/")` open redirect in client login handler (`R-03`), no `sessionVersion` revocation on logout (`R-04`), hardcoded synthetic demo credentials bundled in `/login` client page.
2. **Clinical Data Flow (`Appointment` → `Consultation` → `Admission` → `Discharge`):**
   - `RECEPTION` role is cleanly redacted on `/api/appointments`, `/api/appointments/[id]`, and `/api/patients/[id]`, and cannot hit `/api/consultations` (`403`).
   - **Observed Weakness (`R-01`):** `DOCTOR` scoping stops at `/api/appointments` and `/api/consultations` — `/api/admissions`, `/api/admissions/[id]`, `/api/dashboard`, and `/api/patients/[id]` return hospital-wide patient/admission/consultation/financial graphs.
3. **Financial Ledger Flow (`Bill` → `BillItem` → `Payment` → `Discharge`):**
   - Server integer paise math + `lockBillForUpdate` prevented concurrent double payments (`CC-03`) and item/discharge races (`SB-06`).
   - **Observed Weakness (`R-12`):** `updateBillAdjustments` updates `Bill.discountPaise` in SQL before calling `recalculateBillInTx`, triggering an unhandled PostgreSQL `23514` (`500`) when `discountPaise > subtotalPaise`.
