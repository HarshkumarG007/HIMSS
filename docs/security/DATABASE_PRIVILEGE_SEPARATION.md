# Database Privilege Separation Architecture (`DATABASE_PRIVILEGE_SEPARATION.md`)

**Milestone:** HIMSS Phase 1 — Milestone 02  
**Status:** Applied & Verified on **Neon `audit-staging` (`br-wild-block-av7xfwnw`)** + CI PostgreSQL 18 (`Production` awaits explicit Stage 4 cutover approval)  
**Permission Matrix:** [`POSTGRES_PERMISSION_MATRIX.md`](POSTGRES_PERMISSION_MATRIX.md)  
**Hardening SQL:** [`prisma/sql/privilege-separation.sql`](../../prisma/sql/privilege-separation.sql)  
**Verification Suite:** [`tests/pg/privilege-separation.pg.test.ts`](../../tests/pg/privilege-separation.pg.test.ts)

---

## 1. Security Problem Addressed

Prior to Milestone 02, the live Next.js application runtime (`DATABASE_URL`), Prisma migrations (`prisma migrate deploy`), and demo reset scripts (`scripts/reset-demo.ts`) all authenticated as **`neondb_owner`** (a member of Neon's `neon_superuser` group with table ownership, `CREATEDB`, `CREATEROLE`, and `BYPASSRLS`).

Running the web application as the database owner created two concrete structural weaknesses:
1. A runtime SQL vulnerability or compromised `DATABASE_URL` could execute `ALTER TABLE "AuditLog" DISABLE TRIGGER trg_audit_log_immutable`, `DROP TABLE`, or modify financial `Payment` / clinical `Consultation` records.
2. `20261216100000_auth_audit_security_hardening` permitted `DELETE FROM "AuditLog"` whenever `SET LOCAL hims.allow_audit_purge = 'on'` was active without verifying the caller's role ownership.

---

## 2. Three-Identity Architecture

```mermaid
flowchart LR
    Mig["Migration / Ops CLI<br/>(CI / Offline Release)<br/>MIGRATION_DATABASE_URL"] -->|"neondb_owner (direct)<br/>DDL · prisma migrate deploy · db:reset-demo"| DB[("Neon PostgreSQL 18<br/>Schema: public (18 tables)")]
    App["Vercel / Next.js Runtime<br/>(src/lib/prisma.ts)<br/>DATABASE_URL"] -->|"hims_app (-pooler)<br/>Operational CRUD · Append-Only Ledgers · 0 DDL"| DB
    Audit["Audit Exporter / Verifier<br/>(Milestone 03)<br/>AUDIT_EXPORT_DATABASE_URL"] -->|"hims_audit_reader (-pooler)<br/>SELECT on AuditLog ONLY"| DB
```

### Why Neon `create_postgres_role` Alone Was Insufficient

When provisioning roles via Neon (`access: "read_write"` for `hims_app`, `access: "read_only"` for `hims_audit_reader`), empirical inspection of `information_schema.role_table_grants` and `pg_default_acl` revealed:
1. Neon granted `hims_app` blanket `SELECT, INSERT, UPDATE, DELETE` across **all `18` tables**, including `"AuditLog"`, `"Payment"`, `"Consultation"`, `"Discharge"`, and `"_prisma_migrations"`, plus `ALTER DEFAULT PRIVILEGES` auto-granting `arwd` on future tables.
2. Neon granted `hims_audit_reader` blanket `SELECT` across **all `18` tables**, exposing `"User"` (`passwordHash`), `"Patient"`, `"Consultation"`, and `"Payment"`.
3. Schema `public` retained `=U` (`PUBLIC` `USAGE`), and `prevent_audit_log_mutation()` retained default `PUBLIC` execution.

[`prisma/sql/privilege-separation.sql`](../../prisma/sql/privilege-separation.sql) strips **all `PUBLIC` and blanket Neon default grants** immediately and applies the closed-world [`POSTGRES_PERMISSION_MATRIX.md`](POSTGRES_PERMISSION_MATRIX.md), while [`20261217040000_privilege_separation_audit_guard`](../../prisma/migrations/20261217040000_privilege_separation_audit_guard/migration.sql) restricts `hims.allow_audit_purge` strictly to table owners (`pg_has_role(current_user, table_owner_oid, 'MEMBER')`) or PostgreSQL superusers.

---

## 3. Environment Variable Separation

| Environment Variable | Identity | Connection Mode | Where Stored |
| :--- | :--- | :--- | :--- |
| **`DATABASE_URL`** | `hims_app` | Neon `-pooler` (`?sslmode=require&pgbouncer=true`) | Vercel Runtime (`Production` & `Preview`), staging test app |
| **`MIGRATION_DATABASE_URL`** | `neondb_owner` | Neon **direct** host (`:5432`, no `-pooler`) | Local operator shell / protected CI deploy secret (**never** Vercel runtime) |
| **`AUDIT_EXPORT_DATABASE_URL`** | `hims_audit_reader` | Neon `-pooler` or direct | Milestone 03 Audit Export job only |

### Connection Pooling & Prisma Compatibility
- Neon `-pooler` endpoints operate behind PgBouncer transaction pooling. Setting `?pgbouncer=true&sslmode=require` on `hims_app`'s `DATABASE_URL` avoids Prisma prepared-statement collisions (`prepared statement "..." already exists`) across recycled pooled backends, while interactive `withTransaction` calls (`Bill FOR UPDATE`, `Bed FOR UPDATE NOWAIT`, `pg_advisory_xact_lock`) remain bound to a single backend connection for transaction duration.
- Prisma migrations (`prisma migrate deploy`) use the **direct** `MIGRATION_DATABASE_URL` endpoint (`DATABASE_URL=$MIGRATION_DATABASE_URL npx prisma migrate deploy`) because migration advisory locks span multi-statement sessions.

---

## 4. Reproducible Staging Application & Verification

### Provisioning Sequence (`audit-staging`)
1. Preserve rollback checkpoint before changing grants: instant copy-on-write branch `audit-staging-pre-priv` (`br-orange-rain-avh2wb7k`, LSN `0/8E52738`, `no_compute: true`) alongside production snapshot `snap-billowing-river-avk96bsl`.
2. Create restricted login roles in Neon Control Plane (`create_postgres_role` on `audit-staging`).
3. Deploy additive audit-guard migration as owner (`MIGRATION_DATABASE_URL`):
   ```bash
   DATABASE_URL="$MIGRATION_DATABASE_URL" npx prisma migrate deploy
   ```
4. Apply idempotent least-privilege grant matrix on `neondb` and `himss_pg_test`:
   ```bash
   DATABASE_URL="$MIGRATION_DATABASE_URL" npm run db:privileges:apply
   ```
5. Verify PostgreSQL catalog state cleanly:
   ```bash
   DATABASE_URL="$MIGRATION_DATABASE_URL" npm run verify:pg-objects
   DATABASE_URL="$MIGRATION_DATABASE_URL" npm run verify:privileges
   ```
6. Run positive + negative role isolation tests (`tests/pg/privilege-separation.pg.test.ts`) and full end-to-end app workflows running under `hims_app`.

### Observed Stage 3 Verification Evidence (`audit-staging`)
- **Catalog & Permission Matrix (`verify:privileges`):** Passed on both `neondb` and `himss_pg_test` (`PUBLIC` revoked, zero unintended `pg_default_acl` leaks, `hims_app` restricted to exact `17`-table operational + append-only matrix, `hims_audit_reader` restricted solely to `AuditLog SELECT`).
- **Role-Isolated PostgreSQL Tests (`tests/pg/privilege-separation.pg.test.ts` over Neon `-pooler` `?pgbouncer=true`):** `5/5` tests passed (`129.76s`), proving `42501` rejection on `AuditLog`, `Payment`, `Consultation`, `PrescriptionItem`, `Discharge` updates/deletes, `DELETE` blocks across `10` non-deletable tables, `_prisma_migrations` isolation, DDL/trigger-disable rejection, `hims_audit_reader` PHI blocking, and complete clinical + billing + discharge workflow execution as `hims_app`.
- **Compiled Next.js Server (`next start` + `npm run verify:e2e`) Strictly Under `hims_app`:** Passed all `8` workflow steps (`HIMS-2026-00025`, `BILL-2026-00009`, RBAC, `409` duplicate slot & lock checks, `DISCHARGE_DUES_OVERRIDE`), followed by `verify:invariants` passing (`2 occupied bed(s) == 2 active admission(s); 10 bill(s)`).
- **Destructive Purge Guard Under Runtime Credentials (`scripts/reset-demo.ts` as `hims_app`):** Exited `1` with PostgreSQL `42501: permission denied for table AuditLog`, proving runtime compromise cannot invoke `reset-demo` even if environment guards are bypassed.

---

## 5. Rollback, Repeatability & Operational Alerting

Because privilege separation is purely additive on roles and SQL grants (`0` destructive column or row drops):

1. **Application Rollback (instant, `<30s`):** Revert `DATABASE_URL` in Vercel / runtime `.env` back to the prior credential and redeploy/restart.
2. **SQL Grant Rollback ([`rollback-privilege-separation.sql`](../../prisma/sql/rollback-privilege-separation.sql)):** Reverts `PUBLIC` schema usage and operational CRUD grants while preserving `trg_audit_log_immutable`, verified cleanly via DR drill (`dr-drill-20261217`: rollback -> expected `verify:privileges` exit `1` -> re-run `db:privileges:apply` -> `PRIVILEGES OK`).
3. **Database Snapshot Restore ([`DISASTER_RECOVERY.md`](../operations/DISASTER_RECOVERY.md)):** Tested on isolated branch `br-nameless-hat-avzn0c3q` from snapshot `snap-billowing-river-avk96bsl` (`verify:invariants`, forward `6 -> 8` migration, idempotent `db:privileges:apply` × 2).
4. **Operational Error & Security Alerting ([`api-response.ts`](../../src/lib/api-response.ts), [`health/route.ts`](../../src/app/api/health/route.ts)):** Emits sanitized structured JSON alerts `[DB_SECURITY_ALERT]` (for `42501` / `"AuditLog is append-only"` / owner errors) and `[DB_CONNECTIVITY_ALERT]` (for `P1001` / `P1002` connectivity loss) to runtime logs without exposing query text or credentials in HTTP responses.

---

## 6. Stage 4 Production Cutover Gate (Requires Explicit Approval)

Production `DATABASE_URL` (`br-snowy-mountain-avv99u0g`) **has NOT been modified automatically**. Production cutover requires explicit human authorization after verifying:
1. All staging integration and full real-PostgreSQL suites (`test:pg`) pass under hardened `audit-staging`.
2. Full end-to-end application workflow (`verify:e2e`) completes against a local production server running strictly as `hims_app` (`-pooler`).
3. Additive migration `20261217040000_privilege_separation_audit_guard` + `db:privileges:apply` + `verify:privileges` are applied to Neon `production` as `neondb_owner` *after* refreshing the Neon manual snapshot.
4. Vercel `DATABASE_URL` is rotated cleanly from `neondb_owner` to `hims_app` (`?pgbouncer=true&sslmode=require`), redeployed, and read-only smoke checks (`/api/health`, `/billing/...`) pass cleanly.

---

## 7. Explicit Threat Model Limitations

PostgreSQL privilege separation eliminates single-credential owner escalation from application runtime vulnerabilities, **but does not solve**:
- **Compromised `neondb_owner` / Neon account access:** The migration owner still holds DDL and `"AuditLog"` ownership privileges (`pg_has_role(..., table_owner)`).
- **Authorized-role application abuse:** If an authenticated user abuses valid API endpoints within RBAC rules to overwrite mutable columns (e.g., `Patient.address`), `hims_app` legitimately executes that `UPDATE`.
- **External verifiable audit proof:** Cryptographic hash chaining and independent out-of-database audit checkpoints are deferred to **Milestone 03 (`Audit Exports`)**.
