# System Architecture — HIMSS Portal

## 1. High-Level Architecture
HIMSS Portal uses a **Modular Monolith** built on **Next.js (App Router) + TypeScript** backed by **Neon PostgreSQL** via **Prisma ORM**.

```text
[ Browser (Desktop / Tablet / Mobile) ]
         │  HTTPS + HttpOnly Session Cookie (hims_session)
         ▼
[ Next.js App Router (Node.js / Fluid Compute) ]
  ├── UI Pages & Client Components (src/app/(dashboard)/*)
  ├── Edge/Proxy Guard & Origin Check (src/proxy.ts)
  └── REST API Route Handlers (src/app/api/*)
         │
         ├── Auth & RBAC Matrix (src/lib/auth.ts, src/lib/rbac.ts)
         ├── Pure Domain Libs (ist.ts, money.ts, rates.ts, uhid.ts)
         ├── Zod Input Validators (src/validators/*)
         └── Transactional Domain Services (src/services/*)
                │  Prisma Client (withTransaction)
                ▼
         [ PostgreSQL Database (Partial Unique Indexes) ]
```

### Why Modular Monolith?
- **Engineering Velocity & Zero Distributed Overhead:** Single repository, single TypeScript codebase, zero CORS drift, shared Zod schemas between frontend forms and backend route handlers, and atomic SQL transactions without distributed sagas.
- **Clean Separation of Concerns:** Route handlers remain thin HTTP adapters; all transactional business logic and invariants live in `src/services/*`.

## 2. Frontend Architecture
- **App Router Layout Groups:**
  - `src/app/(auth)/login/page.tsx`: Public login page with demo-credential quick-fill helper (clearly marked synthetic evaluation accounts).
  - `src/app/(dashboard)/layout.tsx`: Server-verified authenticated shell rendering role-filtered sidebar navigation, mobile drawer, header with current user/role badge, and logout action.
- **UI Data Flow:**
  - Interactive dashboards, searchable tables, and workflow drawers fetch/mutate through `/api/*` endpoints with optimistic/explicit loading states, inline Zod validation errors, and confirmation dialogs for critical mutations (cancel appointment, finalize discharge, deactivate user).

## 3. Backend Architecture
Every API endpoint under `src/app/api/**` follows a strict 4-stage pipeline:
1. **Authentication:** Extract and verify signed JWT from `hims_session` cookie (`requireAuth(req)`). Rejects unauthenticated or inactive users with `401 Unauthorized`.
2. **Authorization:** Check `user.role` against endpoint policy (`requireRole(user, [...])`). Rejects unauthorized roles with `403 Forbidden`.
3. **Validation:** Parse JSON body / query params with Zod (`safeParse`). Rejects invalid inputs with `400 Bad Request` and structured field errors.
4. **Service Execution & Error Mapping:** Call `src/services/*`. Domain conflicts (occupied bed, duplicate slot, pending dues on discharge) throw typed `AppError` instances mapped to `409 Conflict` or `422 Unprocessable Entity`. Unexpected errors log safely server-side and return generic `500` JSON without stack traces.

## 4. Database Architecture & Transaction Boundaries
- **Engine:** PostgreSQL 16+ (local Docker / local Postgres 18 or managed Neon / Supabase in production).
- **Critical Atomic Transactions (`prisma.$transaction`):**
  1. **UHID Generation + Patient Creation:** Atomically increments `UhidCounter` (`HIMS-YYYY-NNNNN`) inside patient creation.
  2. **Appointment Booking:** Validates doctor active state + date validity and relies on partial unique index `(doctorId, scheduledAt) WHERE status <> 'CANCELLED'`.
  3. **Consultation Saving:** Upserts `Consultation` + replaces `PrescriptionItem` rows + updates `Appointment.status = 'COMPLETED'` atomically.
  4. **IPD Admission & Bed Allocation:** Conditional update on `Bed` (`where: { id: bedId, status: 'AVAILABLE' }`) + creates `Admission` (`ADMITTED`). PostgreSQL partial unique index on `Admission(bedId) WHERE status = 'ADMITTED'` enforces mutual exclusion at the DB layer.
  5. **Billing Recalculation:** Any bill item mutation, discount/tax update, or payment creation locks/re-reads items and payments inside a transaction and writes exact integer paise totals (`subtotalPaise`, `taxPaise`, `grandTotalPaise`, `amountPaidPaise`, `balancePaise`, `paymentStatus`).
  6. **Discharge & Bed Release:** Checks `bill.balancePaise === 0` (or verifies `user.role === 'ADMIN'` + `overrideReason` and writes `AuditLog`), creates `Discharge`, marks `Admission.status = 'DISCHARGED'`, and updates `Bed.status = 'AVAILABLE'` in one transaction.

## 5. Authentication & Authorization Flow
- Passwords hashed with `bcryptjs` (salt rounds = 10).
- Login sets `hims_session` cookie (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production) containing HS256 JWT (`sub`, `role`, `name`, `exp` = 12h) signed with `AUTH_SECRET`.
- `requireAuth()` re-validates user existence and `active === true` against PostgreSQL on sensitive/authenticated API calls so deactivated accounts lose access immediately.

## 6. Deployment Architecture
- **Platform:** Vercel (Node.js runtime / Fluid Compute — no Edge runtime needed for `bcryptjs` or Prisma) or single Node container on Render/Railway.
- **Database:** Managed PostgreSQL (Neon or Supabase) with pooled connection string (`DATABASE_URL`) and direct migration URL (`DIRECT_URL` if applicable).
- **Configuration:** All secrets supplied via environment variables; `.env.example` committed with placeholders only.
