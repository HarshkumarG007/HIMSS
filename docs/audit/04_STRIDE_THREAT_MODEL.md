# 04 — STRIDE Threat Model

**System Scope:** HIMSS Portal (`bd7b942`) across Trust Boundaries `TB-1` (`Internet <-> src/proxy.ts`), `TB-2` (`Client <-> Route Handlers`), and `TB-3` (`Services <-> Neon PostgreSQL`).

---

| Category | Threat Vector | Affected Component | Verified Existing Control | Verified Gap / Risk |
|---|---|---|---|---|
| **S — Spoofing** | Credential stuffing / password guessing against public demo & staff accounts | `POST /api/auth/login` | `bcryptjs` hash (`10` rounds), generic error text, `active` user check | **R-02:** Unthrottled login (`8/8` attempts -> `401`) |
| **S — Spoofing** | Phishing victim via crafted post-login redirect | `/login?next=//evil.example.com` | `nextPath.startsWith("/")` | **R-03:** Accepts protocol-relative `//` & `/\` URLs (`CWE-601`) |
| **S — Spoofing** | Replay of copied `hims_session` cookie after victim logs out | `src/lib/auth.ts`, `logout/route.ts` | Cookie cleared client-side; `12h` exp; DB `active` reload | **R-04:** No `sessionVersion` server revocation; missing `iss`/`aud` |
| **T — Tampering** | Cross-site mutating request omitting `Origin` | `src/proxy.ts` | Rejects mismatched `Origin` (`403`); `SameSite=Lax` cookie | **R-06:** `Sec-Fetch-Site: cross-site` & `Referer` unchecked when `Origin` omitted |
| **T — Tampering** | Forged `uhid`, `balancePaise`, `overrideById`, or status transition | Zod schemas & services | `.strict()` schemas, atomic state maps, 12 SQL `CHECK`s | **R-12:** `discountPaise > subtotal` hits DB `CHECK` before service calculation (`500`) |
| **T — Tampering** | Altering or deleting `AuditLog` via SQL/compromised connection | `"AuditLog"` PostgreSQL table | App code only creates/reads logs | **R-07:** Raw SQL `UPDATE "AuditLog"` succeeded (`mutable=true`) |
| **R — Repudiation** | Disputing who accessed/modified clinical, login, admission, or payment state | Service & auth handlers | `AuditLog` records users, beds, bill edits & discharge overrides | **R-07:** Login attempts, admissions, consultations, and payments not logged |
| **I — Info Disclosure** | Authenticated `DOCTOR` viewing peer doctors' inpatients, notes & bills | `/api/admissions`, `/api/patients/[id]`, `/api/dashboard` | `RECEPTION` redaction; `DOCTOR` scoped on consultations/appts | **R-01:** `DOCTOR` sees all admissions, patient bills & cross-doctor consultations |
| **I — Info Disclosure** | Stack traces, credentials, or cached PHI JSON leaks | `api-response.ts`, `next.config.ts` | `Cache-Control: no-store`, generic error messages, zero `passwordHash` leaks | **R-06:** Missing `Content-Security-Policy` |
| **D — Denial of Service** | Concurrent admission contention exhausting transaction timeouts | `ward-admission-service.ts` | `withTransaction` `maxWait=10s`, `timeout=20s` | **R-10:** 8-way bed burst returned `2`× `500` (`P2028`); **R-08:** unbounded GETs; **R-05:** `zod` memory advisory |
| **E — Elevation of Privilege** | `DOCTOR` modifying appointment statuses outside `ROLE_PERMISSIONS` | `/api/appointments/[id]/status` vs `rbac.ts` | Backend `DOCTOR` own-appt check enforces doctor ownership | **R-08:** Policy matrix mismatch (`rbac.ts` vs route guard) |
