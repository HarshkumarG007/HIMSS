# Enterprise Production Readiness & Compliance Checklist (`ENTERPRISE_READINESS_CHECKLIST.md`)

**Repository:** `HarshkumarG007/HIMSS` · **Last Updated:** `2026-12-19 IST`

> **Mandatory Legal & Clinical Boundary:** HIMSS Portal is an **evaluation showcase using synthetic data only**. Implementing technical controls (RBAC, TLS, audit triggers, CSP nonces, automated tests) **does not** constitute legal, clinical, or regulatory certification under India's **DPDP Act 2023**, **CERT-In Directions (2022)**, **ABDM/NDHM**, **HIPAA**, or **ISO 27001**. Real patient PHI/SPDI must **never** be entered into this system until every organizational, legal, and infrastructure item below is independently reviewed and signed off by qualified owners.

---

## 1. Technical Controls Status (Implemented & Empirically Verified)

| Domain | Control | Status | Evidence / Reference |
| :--- | :--- | :--- | :--- |
| **Database Integrity** | Partial unique indexes (`3`), `CHECK` constraints (`19`), `FOR UPDATE NOWAIT`, per-year sequences (`21`), `4` `SECURITY DEFINER` helpers | **Implemented & PG Verified** | `prisma/migrations/`, `npm run verify:pg-objects` |
| **Financial Accuracy** | Integer-paise math, half-up GST, `PaymentKind` (`PAYMENT`/`REFUND`), `(billId, idempotencyKey)` SHA-256 deduplication, `NO_CHARGE` & credit guards | **Implemented & PG Verified** | `src/lib/money.ts`, `tests/unit/money-property.test.ts`, `tests/pg/payment-idempotency.pg.test.ts` |
| **DB Privilege Separation** | Three roles (`neondb_owner`, `hims_app`, `hims_audit_reader`), zero `PUBLIC` grants, `0` `AuditChainState` runtime grants | **Implemented & Prod Verified** | `prisma/sql/privilege-separation.sql`, `npm run verify:privileges` |
| **Tamper-Evident Audit Chain** | `trg_audit_log_immutable` + serialized `SECURITY DEFINER` `trg_audit_log_seal_chain` (`20261219020000`/`20261219030000`), fail-closed `AuditExport`, offline `Ed25519` verify | **Implemented & Prod Verified** | `docs/security/AUDIT_EXPORT_VERIFICATION.md`, `npm run audit:verify:exports` |
| **HTTP & API Hardening** | Per-request CSP nonce (`script-src` + `style-src` with `'strict-dynamic'`, zero `'unsafe-inline'`), `HSTS` preload, `COOP`/`CORP` `same-origin`, CSRF `Origin`/`Sec-Fetch-Site`, JSON `404` catchall, streamed `4 KB`/`64 KB` body caps, `VERCEL=1` strict IP resolution, multi-IP lockout threshold, per-actor rate limits, dummy bcrypt timing equalization, strict integer pagination | **Implemented & Verified** | `src/proxy.ts`, `next.config.ts`, `docs/VERIFICATION.md` (`ADR-027`) |
| **Authentication & Sessions** | `bcryptjs` cost-10, protocol-gated `__Host-hims_session` (`HttpOnly; Secure; SameSite=Lax`), `sessionVersion` revocation, `React.cache()` `DOCTOR`-only join | **Implemented & Verified** | `src/lib/session-token.ts`, `src/lib/auth.ts`, `tests/unit/session-revocation.test.ts` |
| **Accessibility (Automated)** | WCAG 2.2 AA contrast (`canvas` CSS color engine), `htmlFor` bindings, `role="alert"` / `aria-live`, `ConfirmModal` focus trap + `Escape`, `375`/`768`/`1280px` zero-overflow, Chromium CDP `Accessibility.getFullAXTree` landmark/name checks | **Automated Verified** | `tests/unit/accessibility.test.ts`, `tests/e2e/verify_browser_e2e.py` |
| **PITR Restore Drills** | Rehearsed Neon snapshot & PITR backup-branch restore (`12 -> 16`, `1m7s`), temporary clone deleted cleanly (`br-aged-moon-avq1tk3q`); frozen backup retained (`br-nameless-term-avvzptk9`) | **Executed & Verified** | `docs/operations/DISASTER_RECOVERY.md`, `docs/VERIFICATION.md` |
| **Dependency Gate** | Fail-closed expiring `audit:deps` allowlist (`0` critical, `0` unallowlisted high) | **CI Enforced** | `audit-allowlist.json`, `scripts/check-audit-allowlist.ts` |

---

## 2. Outstanding Human, Legal & Enterprise Operational Sign-Offs

Complete these **before** any real clinical pilot or non-synthetic patient onboarding:

### A. Privacy & Regulatory Governance (`DPDP Act 2023` / `ABDM`)
- [ ] Appoint Data Protection Officer (DPO) / grievance redressal contact and publish formal privacy notice.
- [ ] Implement explicit granular patient consent capture, withdrawal ledger, and data-principal access/correction/erasure workflows (reconciled against statutory medical-record retention laws).
- [ ] Execute Data Processing Agreements (DPAs) and India data-residency review (current Neon/Vercel showcase regions are `us-east-1` / `iad1`, **not** India `ap-south-1`).
- [ ] Disable public demo accounts (`@hims.demo`), quick-fill buttons, and open credential lists on `/login`.
- [ ] Complete independent third-party clinical safety validation and VAPT (penetration test).

### B. Security Operations & Logging (`CERT-In 2022` Directions)
- [ ] Stream structured application, DB security (`[DB_SECURITY_ALERT]`), and audit-export logs to external WORM/SIEM storage with **`180`-day rolling retention** inside approved jurisdiction.
- [ ] Configure automated NTP clock-synchronization attestation and incident-reporting runbook (6-hour CERT-In notification workflow).
- [ ] Rotate `AUTH_SECRET`, `hims_app`, `hims_audit_reader`, and `neondb_owner` passwords on scheduled cadence via managed secret store; add `Ed25519` offline audit signing (`AUDIT_SIGNING_PRIVATE_KEY_PEM`) on scheduled off-host exporter.
- [ ] Implement MFA (TOTP/WebAuthn), self-service password reset, and per-user session device management.
- [ ] Track upstream fix for dev-only CLI advisory `prisma -> @prisma/config -> effect <=3.22.0` (`GHSA-7589-6fvf-x4pw`, allowlist expiry **`2027-03-31`**).

### C. Cloud Infrastructure, IAM & Reliability
- [ ] Enable private networking / IP allowlists between compute and PostgreSQL; restrict Neon & Vercel project membership with SSO/MFA and least-privilege IAM roles.
- [ ] Configure automated scheduled PITR / cross-region backup restore drills with measured quarterly RTO/RPO reports.
- [ ] Enable OpenTelemetry tracing, uptime/error-rate SLO alerting, and synthetic canary probes on critical booking/admission/billing flows.
- [ ] Populate GitHub `production` environment `MIGRATION_DATABASE_URL` secret with required reviewer approval gates before merging schema migrations.
- [ ] Scale PostgreSQL pooling / PgBouncer sizing and re-run `k6` soak (`30m+`) against production-tier compute prior to high-volume hospital rollout.

### D. Human Assistive-Technology Accessibility Sign-Off
- [ ] Manual keyboard-only & screen-reader walkthrough using **NVDA + Firefox/Chrome** (Windows), **VoiceOver + Safari** (macOS/iOS), and **TalkBack** (Android) — automated CDP AXTree checks do not replace real screen-reader usability testing.
- [ ] Verify high-contrast / forced-colors mode, 200% browser zoom reflow, and live-region announcement cadence during multi-step billing/discharge transitions.
