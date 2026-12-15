# Security & Reliability Specification (`security.md`)

## 1. Password Security
- Hash all passwords using `bcryptjs` with **10+ salt rounds** (`bcrypt.hash(plain, 10)`).
- Never store plaintext passwords in the database, logs, seed output, or error messages.
- Enforce minimum password length (`>= 8` characters) on user creation/password updates.
- Never select or serialize `passwordHash` in any API response.

## 2. Authentication & Session Management
- Issue HS256-signed JWTs via `jose` stored inside an `HttpOnly`, `SameSite=Lax`, `Path=/` cookie (`hims_session`), with `Secure: process.env.NODE_ENV === 'production'`.
- Token expiry: **12 hours**.
- On every protected API request, `requireAuth()`:
  1. Verifies the JWT signature and expiry using `process.env.AUTH_SECRET`.
  2. Queries `User` by `sub` (`id`) and verifies `active === true`.
  3. Returns `401 Unauthorized` if missing, expired, invalid, or deactivated.
- Logout clears the `hims_session` cookie immediately (`maxAge: 0`).

## 3. Authorization (Backend RBAC Matrix)
Frontend route guards improve UX only; **all authorization is enforced inside API route handlers via `requireRole()`**:

| Resource / Action | ADMIN | RECEPTION | DOCTOR |
| :--- | :---: | :---: | :---: |
| User CRUD & Status Toggle | Allow | `403` | `403` |
| Doctor Create/Edit/Toggle | Allow | `403` | `403` |
| Doctor List / View | Allow | Allow | Allow |
| Patient Create / Edit | Allow | Allow | `403` |
| Patient View / Search / Profile | Allow | Allow | Allow |
| Appointment Create / Edit / Cancel | Allow | Allow | `403` (status only for own) |
| Appointment View | All | All | Assigned only |
| Consultation Save / Complete | Allow | `403` | Assigned only (locked once `COMPLETED`) |
| Ward / Bed Create / Edit Status | Allow | View only | `403` |
| IPD Admission & Bed Allocation | Allow | Allow | View Inpatients |
| Billing & Payments (Create/Edit/Pay) | Allow | Allow | `403` |
| Standard Discharge (`balance === 0`) | Allow | Allow | `403` |
| **Override Unpaid Discharge (`balance > 0`)** | **Allow (Audited)** | **`403`** | **`403`** |
| Audit Logs View | Allow | `403` | `403` |

## 4. Input Validation, Origin Guard & Injection Protection
- All request payloads and query filters are validated with **Zod** (`strict` type parsing, bounded string lengths, positive integer checks for prices/quantities, valid enum checks, non-cash payment reference checks, and `Asia/Kolkata` date boundaries).
- `proxy.ts` enforces same-origin `Origin` verification (`403 FORBIDDEN_ORIGIN`) on cross-origin mutating `/api/*` requests.
- Prisma parameterized queries prevent SQL injection across all search and filter queries.

## 5. Secrets & Error Handling
- Required env vars (`DATABASE_URL`, `AUTH_SECRET`) stored exclusively in `.env` (gitignored) and deployment provider secrets; `.env.example` contains placeholder keys only.
- Startup check warns/fails clearly if `AUTH_SECRET` is absent in production.
- Global API error helper catches Prisma `P2002` (unique constraint), `P2025` (record not found), Zod validation errors, and domain `AppError`s, returning clean HTTP codes and non-sensitive messages without stack traces.

## 6. Audit Logging & Synthetic Data Policy
- Critical governance actions write immutable `AuditLog` rows (`actorUserId`, `action`, `entityType`, `entityId`, `details`, `createdAt`):
  - `DISCHARGE_DUES_OVERRIDE` (includes `billId`, `outstandingPaise`, `overrideReason`)
  - `USER_CREATED`, `USER_UPDATED`, `USER_STATUS_CHANGED`
  - `BED_STATUS_CHANGED`, `BILL_ITEM_UPDATED`, `BILL_ITEM_DELETED`, `BILL_ADJUSTMENTS_UPDATED`
- Only **synthetic demo data** is permitted in seed scripts, documentation, tests, and live demos. Real patient PII/PHI must never be entered.
