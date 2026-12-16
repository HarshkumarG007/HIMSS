# Phase E1 Migration Rollback & Recovery Guide (`13_E1_ROLLBACK_AND_RECOVERY.md`)

**Scope:** Forward migrations introduced in Phase E1 (`20261217000000_phase_e1_security_identity_concurrency` and `20261217010000_patient_nfkc_normalization`)  
**Status:** Verified on isolated `audit-staging` (`br-wild-block-av7xfwnw`); **NOT deployed to production Neon (`br-snowy-mountain-avv99u0g`)** as of `2026-12-16`.

---

## 1. Forward Migration Compatibility Summary

| Migration | Schema & Data Effects | Destructive Impact |
|---|---|---|
| `20261217000000_phase_e1_security_identity_concurrency` | 1) Drops `NOT NULL` on `"AuditLog"."actorUserId"` and replaces FK with `ON DELETE SET NULL`.<br>2) Adds `"LoginAttempt_updatedAt_idx"`.<br>3) Adds `"Patient"."canonicalName"` / `"canonicalPhone"` (`DEFAULT ''`), backfills normalized values, adds non-unique index `"Patient_canonicalName_canonicalPhone_idx"`.<br>4) Adds nullable `"Consultation"."authoredByUserId"` (`ON DELETE SET NULL`), backfills from `"Doctor"."userId"`, adds index. | **None.** Additive schema only; existing patient, clinical, billing, and audit rows remain intact. |
| `20261217010000_patient_nfkc_normalization` | Recomputes `"Patient"."canonicalName"` / `"canonicalPhone"` using PostgreSQL built-in `normalize(..., NFKC)` only where rows differ. | **None.** Original `"Patient"."fullName"` and `"Patient"."phone"` are never overwritten or merged. |

**Pre-Migration Production Snapshot (Read-Only Verified `2026-12-16`):**
- `Patient` rows: `4` (`0` blank names/phones, `0` duplicate canonical pairs)
- `Consultation` rows: `0` (`0` unlinked doctor accounts)
- Active `ADMIN` users: `1`
- `_prisma_migrations`: `3` baseline migrations applied (`init`, `financial_check_constraints`, `auth_audit_security_hardening`)

---

## 2. Safe Pre-Migration & Recovery Procedure

Before applying any migration to production Neon (`br-snowy-mountain-avv99u0g`):
1. **Create an instant Neon branch or snapshot** (`create_snapshot` / PITR checkpoint) immediately prior to `prisma migrate deploy`.
2. **Run dry-run patient duplicate inspection:** `npx tsx scripts/check-patient-duplicates.ts` to verify `exactCanonicalIdentityCollisionGroups` and `sharedPhoneDistinctNameFamilyGroups`.
3. **Deploy additive migrations forward** (`npx prisma migrate deploy`), followed immediately by `npm run verify:pg-objects` and `npm run verify:invariants`.
4. **If an application regression occurs after migration:** roll back **application code** (Vercel deployment rollback) first. Because E1 schema additions (`canonicalName`, `canonicalPhone`, `authoredByUserId`, `LoginAttempt_updatedAt_idx`, nullable `actorUserId`) are backwards-compatible with older read/write code—except older code writing `actorUserId` strictly non-null—rolling back Vercel code does **not** require destructive schema drops.

---

## 3. Rollback Limitations & Exact Reversible SQL

> [!CAUTION]
> **Critical Limitation — `AuditLog.actorUserId` (`ON DELETE SET NULL` → `NOT NULL`):**  
> Once `20261217000000` is active, anonymous failed login events (`LOGIN_FAILED`, `LOGIN_FAILED_DISABLED`) intentionally store `actorUserId = NULL`. PostgreSQL **cannot** restore `ALTER TABLE "AuditLog" ALTER COLUMN "actorUserId" SET NOT NULL` while any `NULL` rows exist, AND `"AuditLog"` is protected by `trg_audit_log_immutable` (`AuditLog is append-only`).

### Safe Non-Destructive Schema Rollback Procedure (If Schema Must Be Reverted)

1. **Take a Neon snapshot / branch backup first.**
2. **Inspect anonymous audit rows (`actorUserId IS NULL`):**
   ```sql
   SELECT COUNT(*) FROM "AuditLog" WHERE "actorUserId" IS NULL;
   ```
3. **Option A — Retain anonymous rows (recommended if forensics must be preserved):**
   Provision or select a dedicated disabled/service user ID (e.g. archived system actor) and repoint only `NULL` rows under an explicit maintenance transaction—or leave `"AuditLog"."actorUserId"` nullable and revert only the remaining columns/indexes cleanly. *(Note: `trg_audit_log_immutable` rejects `UPDATE` on `AuditLog`; to reassign `NULL` rows you must either keep `"actorUserId"` nullable or temporarily alter the trigger strictly during a documented maintenance window.)*
4. **Option B — Purge only synthetic/staging `NULL` audit rows cleanly (test environments):**
   ```sql
   BEGIN;
   SET LOCAL hims.allow_audit_purge = 'on';
   DELETE FROM "AuditLog" WHERE "actorUserId" IS NULL;
   ALTER TABLE "AuditLog" DROP CONSTRAINT IF EXISTS "AuditLog_actorUserId_fkey";
   ALTER TABLE "AuditLog" ALTER COLUMN "actorUserId" SET NOT NULL;
   ALTER TABLE "AuditLog"
     ADD CONSTRAINT "AuditLog_actorUserId_fkey"
     FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
   COMMIT;
   ```
5. **Drop additive E1 columns and indexes cleanly (no clinical/patient data loss):**
   ```sql
   BEGIN;
   DROP INDEX IF EXISTS "Consultation_authoredByUserId_idx";
   ALTER TABLE "Consultation" DROP CONSTRAINT IF EXISTS "Consultation_authoredByUserId_fkey";
   ALTER TABLE "Consultation" DROP COLUMN IF EXISTS "authoredByUserId";

   DROP INDEX IF EXISTS "Patient_canonicalName_canonicalPhone_idx";
   ALTER TABLE "Patient" DROP COLUMN IF EXISTS "canonicalPhone";
   ALTER TABLE "Patient" DROP COLUMN IF EXISTS "canonicalName";

   DROP INDEX IF EXISTS "LoginAttempt_updatedAt_idx";
   COMMIT;
   ```
6. **Reconcile `_prisma_migrations`:** After reverting schema state on a branch/DB, remove or mark rolled back the reverted rows in `_prisma_migrations` (or restore from the pre-migration Neon snapshot / PITR timestamp directly—the fastest zero-risk RTO on Neon).

---

## 4. Last-Administrator Floor Recovery

- Application logic (`lockActiveAdminsForUpdate` in `src/lib/db-locks.ts` + `user-service.ts`) enforces `activeAdmins >= 1` under concurrent deactivations, demotions, and mixed races (`CANNOT_REMOVE_LAST_ADMIN`), and `Appointment`/`Admission`/`Payment`/`Discharge` enforce `onDelete: Restrict` against `User`.
- Because database-level cross-row triggers were intentionally omitted in E1 to avoid blocking legitimate bulk fixtures/seeds, direct raw SQL/ORM scripts outside `user-service.ts` must never bulk-disable `ADMIN` accounts without checking `WHERE role = 'ADMIN' AND active = true` count >= 1.
- If an external operational mistake ever disabled every `ADMIN` account outside the app, recover via a Neon console transaction:
  ```sql
  UPDATE "User" SET "active" = true, "sessionVersion" = "sessionVersion" + 1 WHERE "email" = 'admin@hims.demo' AND "role" = 'ADMIN';
  ```
