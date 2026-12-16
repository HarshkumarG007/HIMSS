# 03 — API Endpoint & RBAC Assessment

**Scope:** All **`28` API route files (`38` HTTP handlers)** verified via both source inspection, automated Vitest route-scan ([security-routes.test.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/tests/integration/security-routes.test.ts)), and live isolated Black/Grey-Box requests against `audit-staging` (`task-1868`, `task-1911`).

---

## 1. Global Route Security Verification

- **Auth Coverage (`35/35` non-public handlers):** All private routes invoke `requireAuth` or `requireRole`; `13/13` probed routes returned `401` unauthenticated (`BB-01-ENUM`).
- **Response Headers:** All routes return `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, and `X-Content-Type-Options: nosniff` via [api-response.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/lib/api-response.ts).
- **Static Caching Prevention:** All parameterless `GET()` routes export `export const dynamic = "force-dynamic"`.
- **Mass Assignment Protection:** Mutating schemas across `src/validators/*` enforce `.strict()`, returning `400 VALIDATION_ERROR` on unknown fields.

---

## 2. Role Policy vs. Enforcement Audit (`ADMIN`, `RECEPTION`, `DOCTOR`)

| Endpoint | Methods | Allowed Roles (Code) | Service / Data Scoping | Empirical Audit Status |
|---|---|---|---|---|
| `/api/health` | `GET` | Public | DB `SELECT 1` | **PASS** (`200`) |
| `/api/auth/login` | `POST` | Public | `bcrypt` verify; generic `401` | **FAIL (`R-02`):** No brute-force `429` throttling |
| `/api/auth/logout` | `POST` | Public | Clears cookie only | **FAIL (`R-04`):** Old cookie works post-logout (`200` on `/api/auth/me`) |
| `/api/auth/me` | `GET` | Authenticated | Reloads `active`, `role`, `doctorId` | **PASS** (`401` after disable `GB-03`) |
| `/api/users`, `/api/users/[id]` | `GET`, `POST`, `PATCH` | `ADMIN` | Blocks self-disable/demote; logs `AuditLog`; strips `passwordHash` | **PASS** (`403` Reception/Doctor) |
| `/api/doctors`, `/api/doctors/[id]` | `GET`, `POST`, `PATCH` | `GET`: All; Write: `ADMIN` | Active filter supported | **PASS** |
| `/api/patients` | `GET`, `POST` | `GET`: All; `POST`: `ADMIN`, `RECEPTION` | Paginated (`limit <= 100`) | **GAP (`R-01`, `R-11`):** `DOCTOR` lists all hospital patients; `+91` phone dup bypasses check |
| `/api/patients/[id]` | `GET`, `PATCH` | `GET`: All; `PATCH`: `ADMIN`, `RECEPTION` | `RECEPTION` clinical notes redacted | **FAIL (`R-01`):** `DOCTOR` receives peer doctors' consultations + patient `bills`/`payments` |
| `/api/appointments`, `[id]` | `GET`, `POST` | `GET`: All; `POST`: `ADMIN`, `RECEPTION` | `DOCTOR` scoped (`403` cross-doctor verified `GB-02`); `RECEPTION` redacted | **PASS** |
| `/api/appointments/[id]/status` | `PATCH` | `ADMIN`, `RECEPTION`, `DOCTOR` | State transitions enforced; `DOCTOR` own appt check | **DRIFT (`R-08`):** `ROLE_PERMISSIONS.DOCTOR` omits `"appointments:write"` |
| `/api/consultations` | `GET`, `POST` | `ADMIN`, `DOCTOR` | `DOCTOR` own-only (`403` Reception); locked on `COMPLETED` | **PASS** |
| `/api/wards`, `/api/beds`, `/api/beds/[id]` | `GET`, `POST`, `PATCH` | `GET`: All; Write: `ADMIN` | Prevents mutating `OCCUPIED` bed (`409`); writes `AuditLog` | **PASS** (`403` Reception on bed patch) |
| `/api/admissions` | `GET`, `POST` | `GET`: All; `POST`: `ADMIN`, `RECEPTION` | **Unscoped `GET` for `DOCTOR`; unbounded list** | **FAIL (`R-01`, `R-10`):** Dr. Sharma reads Dr. Iyer's admissions; 8-way `POST` hit `2`× `500` |
| `/api/admissions/[id]` | `GET` | `ADMIN`, `RECEPTION`, `DOCTOR` | **Unscoped; returns `patient: true` + `bill` + `payments`** | **FAIL (`R-01`):** Dr. Sharma returned `200` on Dr. Iyer's admission with `phone` & `bill` |
| `/api/bills`, `[id]`, `items`, `payments` | `GET`, `POST`, `PATCH`, `DELETE` | `ADMIN`, `RECEPTION` | `lockBillForUpdate`; non-cash ref required; `403` Doctor | **FAIL (`R-12`, `R-08`):** `discountPaise > subtotal` returned `500`; `GET /api/bills` unbounded |
| `/api/discharges` | `GET`, `POST` | `ADMIN`, `RECEPTION` | Locks `Bill->Admission->Bed`; blocks unpaid unless `ADMIN` override + 10-char reason | **GAP (`R-08`):** `GET /api/discharges` unbounded |
| `/api/dashboard` | `GET` | All | Appointments scoped for `DOCTOR` | **FAIL (`R-01`):** `activeAdmissions`, `activeInpatients`, & `pendingDuesPaise` exposed hospital-wide to `DOCTOR` |
| `/api/reports/overview` | `GET` | `ADMIN`, `RECEPTION` | `403` Doctor; search & filter | **GAP (`R-08`):** Unbounded query (`take` missing) |
| `/api/audit-logs` | `GET` | `ADMIN` | Latest `100` entries; `403` Reception/Doctor | **PASS** |
