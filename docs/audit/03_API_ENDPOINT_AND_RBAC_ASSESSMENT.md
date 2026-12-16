# 03 — API Endpoint & RBAC Assessment

**Scope:** All **`28` API route files (`38` HTTP handlers)** verified via both source inspection, automated Vitest route-scan ([security-routes.test.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/tests/integration/security-routes.test.ts), [doctor-isolation.test.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/tests/integration/doctor-isolation.test.ts)), and live post-Stage-D Black/Grey-Box tests on `audit-staging` (`task-2219`).

---

## 1. Global Route Security Verification

- **Auth Coverage (`35/35` non-public handlers):** All private routes invoke `requireAuth` or `requireRole`; `13/13` probed routes returned `401` unauthenticated (`BB-01-ENUM`).
- **Response Headers & CSP:** All API routes return `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, and `X-Content-Type-Options: nosniff`; Next.js emits `Content-Security-Policy` (`frame-ancestors 'none'`) centrally (`next.config.ts`).
- **CSRF Origin & Fetch Metadata (`src/proxy.ts`):** Rejects mismatched `Origin`, `Sec-Fetch-Site: cross-site`, and mismatched `Referer` with `403 FORBIDDEN_ORIGIN`.
- **Static Caching & Mass Assignment Prevention:** Parameterless `GET()` routes export `force-dynamic`; Zod `4.6.7` `.strict()` schemas reject unknown fields (`400`).

---

## 2. Role Policy vs. Enforcement Audit (`ADMIN`, `RECEPTION`, `DOCTOR`) — Post-Stage D

| Endpoint | Methods | Allowed Roles (Code) | Service / Data Scoping | Post-Stage D Audit Status |
|---|---|---|---|---|
| `/api/health` | `GET` | Public | DB `SELECT 1` | **PASS** (`200`) |
| `/api/auth/login` | `POST` | Public | `bcrypt` verify; `LoginAttempt` DB sliding-window throttle; `AuditLog` events | **PASS (`R-02` Resolved):** `401`x`5` -> `429 Retry-After: 300` |
| `/api/auth/logout` | `POST` | Public | Increments DB `User.sessionVersion` + clears cookie | **PASS (`R-04` Resolved):** Post-logout replay -> `401` |
| `/api/auth/me` | `GET` | Authenticated | Reloads `active`, `role`, `sessionVersion`, `doctorId` | **PASS** (`401` on logout, reset, or disable) |
| `/api/users`, `/api/users/[id]` | `GET`, `POST`, `PATCH` | `ADMIN` | Blocks self-disable/demote; bumps `sessionVersion` on pwd/role/active; `AuditLog`; strips `passwordHash` | **PASS** (`403` Reception/Doctor) |
| `/api/doctors`, `/api/doctors/[id]` | `GET`, `POST`, `PATCH` | `GET`: All; Write: `ADMIN` | Active filter supported | **PASS** |
| `/api/patients` | `GET`, `POST` | `GET`: All; `POST`: `ADMIN`, `RECEPTION` | Paginated (`limit <= 100`); `DOCTOR` scoped to own appointments/admissions (`0` search leaks); canonical `+91`/`0` phone dedup | **PASS (`R-01`, `R-11` Resolved)** |
| `/api/patients/[id]` | `GET`, `PATCH` | `GET`: All; `PATCH`: `ADMIN`, `RECEPTION` | `RECEPTION` clinical notes redacted; `DOCTOR` gets `403` if uninvolved, and shared profiles strip peer notes & all bills/payments | **PASS (`R-01` Resolved)** |
| `/api/appointments`, `[id]` | `GET`, `POST` | `GET`: All; `POST`: `ADMIN`, `RECEPTION` | `DOCTOR` scoped (`403` cross-doctor verified); `RECEPTION` redacted | **PASS** |
| `/api/appointments/[id]/status` | `PATCH` | `ADMIN`, `RECEPTION`, `DOCTOR` | State transitions + `DOCTOR` own-appt check aligned with `ROLE_PERMISSIONS.DOCTOR` (`appointments:status_own`) | **PASS (`R-08` Resolved)** |
| `/api/consultations` | `GET`, `POST` | `ADMIN`, `DOCTOR` | `DOCTOR` own-only (`403` Reception); locked on `COMPLETED`; logs `CONSULTATION_COMPLETED` | **PASS (`R-07` Enhanced)** |
| `/api/wards`, `/api/beds`, `/api/beds/[id]` | `GET`, `POST`, `PATCH` | `GET`: All; Write: `ADMIN` | Prevents mutating `OCCUPIED` bed (`409`); strips other doctors' occupant details from `DOCTOR` view; writes `AuditLog` | **PASS (`R-01` Resolved)** |
| `/api/admissions` | `GET`, `POST` | `GET`: All; `POST`: `ADMIN`, `RECEPTION` | `DOCTOR` scoped strictly to `attendingDoctorId`, paginated (`limit <= 100`), strips `phone`/`bill`; `POST` uses `lockBedNowait` + single CAS (`409` under burst) + `ADMISSION_CREATED` audit | **PASS (`R-01`, `R-10` Resolved)** |
| `/api/admissions/[id]` | `GET` | `ADMIN`, `RECEPTION`, `DOCTOR` | Uninvolved `DOCTOR` -> `403`; own admission omits patient financial/bill & unnecessary contact fields | **PASS (`R-01` Resolved)** |
| `/api/bills`, `[id]`, `items`, `payments` | `GET`, `POST`, `PATCH`, `DELETE` | `ADMIN`, `RECEPTION` | `lockBillForUpdate`; `recalculateBillInTx` returns `422 DISCOUNT_EXCEEDS_SUBTOTAL`; bounded `GET` (`limit <= 100`); logs `PAYMENT_RECORDED`; `403` Doctor | **PASS (`R-08`, `R-12` Resolved)** |
| `/api/discharges` | `GET`, `POST` | `ADMIN`, `RECEPTION` | Bounded `GET` (`limit <= 100`); locks `Bill->Admission->Bed`; blocks unpaid unless `ADMIN` override + 10-char reason | **PASS (`R-08` Resolved)** |
| `/api/dashboard` | `GET` | All | `DOCTOR` scoped strictly to own appointments & own admissions (`pendingDuesPaise: null`) | **PASS (`R-01` Resolved)** |
| `/api/reports/overview` | `GET` | `ADMIN`, `RECEPTION` | `403` Doctor; search & filter bounded (`limit <= 100`) | **PASS (`R-08` Resolved)** |
| `/api/audit-logs` | `GET` | `ADMIN` | Latest `100` entries; DB `trg_audit_log_immutable` trigger enforces append-only; `403` Reception/Doctor | **PASS (`R-07` Resolved)** |
