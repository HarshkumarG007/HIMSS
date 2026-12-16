# 08 — OWASP ASVS Security Assessment (Target Level 2 Alignment)

**Method:** Source code review, automated Vitest security checks, and live isolated testing (`bd7b942` against `audit-staging`).  
*Note: Alignment with ASVS controls does not constitute formal third-party ASVS certification.*

---

| ASVS Domain | Control Objective | Observed Evidence | Status & Gaps |
|---|---|---|---|
| **V1 Architecture** | Layered validation, trust boundaries, asset security | Clear App Router / Service / Prisma boundaries; DB constraints backstop app logic; no `.github/workflows` CI checks | **Partial (`R-09`)** |
| **V2 Authentication** | Password hashing, generic errors, brute-force resistance | `bcryptjs` cost `10`; generic `"Invalid email or password"`; active check; **zero login rate-limiting (`BB-05`)** | **Fail (`R-02`)** |
| **V3 Session Management** | `HttpOnly`/`Secure`/`SameSite` cookies, expiration, invalidation | `HttpOnly`, `SameSite=Lax`, prod `Secure`; DB reloads `active`/`role` (`GB-03` disabled -> `401`); **no `sessionVersion` revocation on logout (`BB-06`), missing `iss`/`aud`, `16`-char `AUTH_SECRET` floor** | **Fail (`R-04`)** |
| **V4 Access Control** | Default-deny routes, horizontal/vertical authorization, policy consistency | All `35` private handlers call `requireAuth`/`requireRole`; `403` vertical matrix passes; **doctor cross-doctor inpatient/profile exposure (`GB-02`), `rbac.ts` drift on appointment status (`GB-01`)** | **Fail (`R-01`, `R-08`)** |
| **V5 Validation & Encoding** | Strict schemas, parameterized SQL, safe rendering | Zod `.strict()` blocks mass assignment; parameterized Prisma queries; zero XSS/eval sinks; **`discountPaise > subtotal` unhandled `CHECK` -> `500` (`SB-04`), `/login` `//` open redirect (`R-03`)** | **Fail (`R-03`, `R-12`)** |
| **V6 Stored Cryptography** | Password salting/hashing, JWT HMAC secret handling | `bcryptjs` (`SALT_ROUNDS = 10`); `AUTH_SECRET` required in production; TLS DB & HTTPS | **Partial** (`AUTH_SECRET` should warn/enforce 32+ bytes) |
| **V7 Error Handling & Audit** | Generic client errors, tamper-evident audit logging | Safe JSON error formatter (`no stack trace`); `AuditLog` tracks overrides/users/beds/bill edits; **SQL `UPDATE` on `AuditLog` succeeds (`DB-02`), missing login/admission/consultation/payment logs** | **Fail (`R-07`)** |
| **V8 Data Protection** | Prevent caching of sensitive JSON, minimum DTO exposure | `Cache-Control: no-store` on all APIs; Reception clinical notes redacted; **excessive `patient: true` DTOs & Doctor access to patient bills (`R-01`)** | **Fail (`R-01`)** |
| **V13 API Security** | Method restrictions, CSRF defense, resource limits | `405` on disallowed methods; `Origin` check; **`Sec-Fetch-Site` omitted (`BB-04`), unbounded GET queries (`R-08`)** | **Partial (`R-06`, `R-08`)** |
| **V14 Config & Dependencies** | Security headers, dependency hygiene | `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `poweredByHeader: false`; **CSP missing (`R-06`), `5` high `npm audit` advisories (`R-05`)** | **Fail (`R-05`, `R-06`)** |
