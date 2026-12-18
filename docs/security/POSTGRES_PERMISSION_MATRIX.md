# PostgreSQL Least-Privilege Permission Matrix (`POSTGRES_PERMISSION_MATRIX.md`)

**Milestone:** HIMSS Phase 1 — Milestone 02 (Stage 2)  
**Hardening Script:** [`prisma/sql/privilege-separation.sql`](../../prisma/sql/privilege-separation.sql)  
**Audit Guard Migration:** [`20261217040000_privilege_separation_audit_guard`](../../prisma/migrations/20261217040000_privilege_separation_audit_guard/migration.sql)  
**Verifier:** [`npm run verify:privileges`](../../scripts/verify-privileges.ts)

---

## 1. Three Database Identities

| Role | Purpose | Cluster Flags | Credential Scope |
| :--- | :--- | :--- | :--- |
| **`neondb_owner`** *(or local owner `postgres`/`hims`)* | Schema migrations (`prisma migrate deploy`), privilege provisioning, and isolated staging resets | `CREATEROLE`, `CREATEDB`, `BYPASSRLS` (`neon_superuser` on Neon; **never** `SUPERUSER`) | `MIGRATION_DATABASE_URL` — offline/CI ops only; **never stored in Vercel runtime `DATABASE_URL`** |
| **`hims_app`** | Live Next.js App Router runtime (`src/services/*`, `src/lib/prisma.ts`) via Neon `-pooler` | `LOGIN`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOBYPASSRLS`, `NOREPLICATION` | Production / Staging runtime `DATABASE_URL` |
| **`hims_audit_reader`** | Dedicated read-only audit verification & external hash-chained export (Milestone 03) | `LOGIN`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOBYPASSRLS`, `NOREPLICATION` | `AUDIT_EXPORT_DATABASE_URL` — strictly `"AuditLog"` `SELECT` only |
| **`PUBLIC`** | Default PostgreSQL implicit role | N/A | **Revoked completely** (`0` schema, table, sequence, or function grants in `public`) |

---

## 2. Schema, Default Privileges, Functions & Sequence Matrix

| PostgreSQL Object | `OWNER` (`neondb_owner`) | `hims_app` | `hims_audit_reader` | `PUBLIC` |
| :--- | :---: | :---: | :---: | :---: |
| Schema `public` | `USAGE, CREATE` | `USAGE` only (**no `CREATE`**) | `USAGE` only (**no `CREATE`**) | **None** (`REVOKE ALL`) |
| Future tables/sequences (`ALTER DEFAULT PRIVILEGES`) | Owner full control | **Fail-closed (`0` default grants)** | **Fail-closed (`0` default grants)** | **None** |
| Functions (`prevent_audit_log_mutation()`) | Owner + trigger definition | Revoked (`triggers invoke via internal table binding`) | Revoked | **None** |
| Built-in `pg_catalog` (`pg_advisory_xact_lock`, `hashtextextended`) | Execute | Execute (standard system catalog) | Execute | Standard |

---

## 3. Complete `18`-Table Privilege Matrix (`public` schema)

Every `hims_app` grant below is derived directly from scanning all Prisma and `$queryRaw`/`$executeRaw` calls across `src/`:

| Table (`public`) | `hims_app` Grants | `hims_audit_reader` Grants | Security Rationale |
| :--- | :--- | :--- | :--- |
| **`AuditLog`** | `SELECT`, `INSERT` | **`SELECT` ONLY** | Append-only governance ledger. Runtime cannot `UPDATE`/`DELETE` (`42501`), nor invoke `hims.allow_audit_purge` (trigger enforces `pg_has_role(..., table_owner)`). |
| **`Payment`** | `SELECT`, `INSERT` | None | Immutable financial ledger + `Idempotency-Key`. Payments cannot be edited or deleted once committed. |
| **`Consultation`** | `SELECT`, `INSERT` | None | Immutable clinical consultation records once committed; `hims_audit_reader` sees zero PHI. |
| **`PrescriptionItem`** | `SELECT`, `INSERT` | None | Append-only medication line items written atomically with `Consultation`. |
| **`Discharge`** | `SELECT`, `INSERT` | None | Immutable inpatient discharge/override record (`1` per admission). |
| **`BillItem`** | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | None | Only billing object permitted pre-discharge runtime `DELETE` ([`deleteBillItem`](../../src/services/billing-service.ts#L488)). |
| **`LoginAttempt`** | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | None | Rate-limiter bucket cleanup & expiration pruning ([`rate-limit.ts`](../../src/lib/rate-limit.ts#L91)). |
| **`User`** | `SELECT`, `INSERT`, `UPDATE` | None | Active flags/`sessionVersion` updates & `FOR UPDATE` admin-floor lock; no `DELETE`, hidden from audit reader (`passwordHash` isolation). |
| **`Patient`** | `SELECT`, `INSERT`, `UPDATE` | None | Demographics & contact edits audited; bulk patient erasure blocked at SQL layer. |
| **`Doctor`** | `SELECT`, `INSERT`, `UPDATE` | None | Staff roster activation toggles; no `DELETE`. |
| **`Appointment`** | `SELECT`, `INSERT`, `UPDATE` | None | Status transitions (`CANCELLED` state instead of hard delete) & `FOR UPDATE` locking. |
| **`Ward`** | `SELECT`, `INSERT`, `UPDATE` | None | Ward catalog configuration; no `DELETE`. |
| **`Bed`** | `SELECT`, `INSERT`, `UPDATE` | None | Allocation/release state transitions & `FOR UPDATE NOWAIT`; no `DELETE`. |
| **`Admission`** | `SELECT`, `INSERT`, `UPDATE` | None | `ADMITTED -> DISCHARGED` transitions & `FOR UPDATE`; no `DELETE`. |
| **`Bill`** | `SELECT`, `INSERT`, `UPDATE` | None | Ledger total recalculation & `FOR UPDATE` lock; bills are never hard-deleted. |
| **`UhidCounter`** | `SELECT`, `INSERT`, `UPDATE` | None | Legacy year-counter compatibility table (superseded on hot path by `uhid_seq`). |
| **`BillCounter`** | `SELECT`, `INSERT`, `UPDATE` | None | Legacy year-counter compatibility table (superseded on hot path by `bill_seq`). |
| **`uhid_seq` / `bill_seq`** *(Sequences)* | `USAGE`, `SELECT` (`nextval` / `currval` only; **NO `UPDATE` / `setval`**) | None (`0` grants) | Lock-free monotonic ID allocation (`ADR-021`); runtime cannot rewind sequence counters. |
| **`_prisma_migrations`** | **None (`0` grants)** | **None (`0` grants)** | Migration state/checksums restricted exclusively to migration operator (`neondb_owner`). |

---

## 4. Explicit Privilege & Threat Boundaries

1. **Blocked by this matrix (even if `hims_app` runtime credentials or Vercel `DATABASE_URL` leak):**
   - Dropping/altering schema objects, creating rogue tables/views/functions (`NO CREATE`), or disabling `trg_audit_log_immutable`.
   - Erasing or altering committed financial/clinical audit history (`AuditLog`, `Payment`, `Consultation`, `PrescriptionItem`, `Discharge`).
   - Reading `"Patient"`, `"Consultation"`, `"Payment"`, or `"User.passwordHash"` via `hims_audit_reader` credentials.
   - Bypassing `trg_audit_log_immutable` via `SET LOCAL hims.allow_audit_purge = 'on'`.
2. **Not solved by PostgreSQL role separation alone:**
   - Compromise of **`neondb_owner`** (migration credentials or Neon control plane) can still execute DDL or purge `AuditLog`.
   - Compromised **application logic** executing valid `INSERT`/`UPDATE` statements *within* `hims_app`'s permitted CRUD set (e.g., editing a `Patient` name) still relies on RBAC (`assertPermission`), Zod validation, and immutable append-only `AuditLog` tracking.
   - Independent tamper detection against owner compromise requires **Milestone 03** (external SHA-256 hash-chained audit export stored outside the database).
