# 08 — OWASP ASVS Security Assessment (Target Level 2 Alignment)

**Method:** Source code review, automated Vitest security checks (`12` files / `71` tests), and live isolated testing (`67ad5fd` against `audit-staging`).  
*Note: Alignment with ASVS controls does not constitute formal third-party ASVS certification.*

---

| ASVS Domain | Control Objective | Observed Evidence (Post-Stage D) | Post-Stage D Status |
|---|---|---|---|
| **V1 Architecture** | Layered validation, trust boundaries, asset security | Clear App Router / Service / Prisma boundaries; DB constraints backstop app logic; `.github/workflows/ci.yml` gates added (`R-09` Resolved) | **Aligned** |
| **V2 Authentication** | Password hashing, generic errors, brute-force resistance | `bcryptjs` cost `10`; generic `"Invalid email or password"`; active check; PostgreSQL `LoginAttempt` throttling (`429 Retry-After: 300`, `R-02` Resolved) | **Aligned** |
| **V3 Session Management** | `HttpOnly`/`Secure`/`SameSite` cookies, expiration, invalidation | `HttpOnly`, `SameSite=Lax`, prod `Secure`, `8h` TTL, `iss`/`aud` claims, DB `sessionVersion` revocation on logout/pwd/role/deactivation (`401` replay verified, `R-04` Resolved) | **Aligned** (`AUTH_SECRET` warns `< 32` chars in prod) |
| **V4 Access Control** | Default-deny routes, horizontal/vertical authorization, policy consistency | All `35` private handlers call `requireAuth`/`requireRole`; doctor isolation enforced across APIs/SSR (`R-01` Resolved); `rbac.ts` synced (`appointments:status_own`, `R-08` Resolved) | **Aligned** |
| **V5 Validation & Encoding** | Strict schemas, parameterized SQL, safe rendering | Zod `4.6.7` `.strict()`, parameterized Prisma queries, zero XSS/eval sinks, pre-validated `422 DISCOUNT_EXCEEDS_SUBTOTAL` (`R-12` Resolved), `getSafePostLoginPath` (`R-03` Resolved) | **Aligned** |
| **V6 Stored Cryptography** | Password salting/hashing, JWT HMAC secret handling | `bcryptjs` (`SALT_ROUNDS = 10`); `AUTH_SECRET` required in production (with `<32` char production warning); TLS DB & HTTPS | **Aligned** |
| **V7 Error Handling & Audit** | Generic client errors, tamper-evident audit logging | Safe JSON error formatter; `AuditLog` logs `LOGIN_*`, `USER_*`, `BED_*`, `BILL_*`, `CONSULTATION_COMPLETED`, `ADMISSION_CREATED`, `PAYMENT_RECORDED`, `DISCHARGE_*`; PostgreSQL `trg_audit_log_immutable` trigger (`R-07` Resolved) | **Aligned** |
| **V8 Data Protection** | Prevent caching of sensitive JSON, minimum DTO exposure | `Cache-Control: no-store`; explicit DTO `select`s on patients/admissions/bills; peer clinical notes & billing hidden from uninvolved/doctor views (`R-01` Resolved) | **Aligned** |
| **V13 API Security** | Method restrictions, CSRF defense, resource limits | `405` on disallowed methods; `Origin`, `Sec-Fetch-Site: cross-site`, & `Referer` CSRF checks (`R-06` Resolved); `limit <= 100` bounded lists (`R-08` Resolved) | **Aligned** |
| **V14 Config & Dependencies** | Security headers, dependency hygiene | `Content-Security-Policy`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `poweredByHeader: false`; `zod@4.6.7` fixed (`0` critical advisories); `4` high transitive advisories remain in `@prisma/config` CLI dependency (`R-05` Mitigated) | **Partial (`@prisma/config` transitive dep tracked)** |
