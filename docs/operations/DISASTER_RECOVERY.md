# Disaster Recovery & Snapshot Restoration Runbook (`DISASTER_RECOVERY.md`)

**Executed Drill Date:** 2026-12-17  
**Target Platform:** Neon Serverless PostgreSQL 18 (`raspy-fire-63347580` · `aws-us-east-1`)  
**Safety Boundary:** Drill executed solely on isolated temporary branch `dr-drill-20261217` (`br-nameless-hat-avzn0c3q`); live `production` (`br-snowy-mountain-avv99u0g`) remained online and unmutated throughout.

---

## 1. Executed Snapshot Restore Drill Evidence

| Step | Action Executed | Observed Outcome / Timing |
| :--- | :--- | :--- |
| **1. Snapshot Source** | Selected manual recovery checkpoint `snap-billowing-river-avk96bsl` (`pre-milestone-01-payment-idempotency`, LSN `0/1FC7880`, captured `2026-12-16T21:14:01Z`, `33.8 MB` logical size) | Verified pre-upgrade state on source branch `br-snowy-mountain-avv99u0g` |
| **2. Isolated Restore** | Invoked `restore_snapshot` (`finalize: false`) into new branch `dr-drill-20261217` (`br-nameless-hat-avzn0c3q`) at `2026-12-17T06:19:11Z` | Branch created & marked `restore_status: "restored"` in **`~5s` (`~1m6s` including forward migration, repeatability, rollback & verification drill)** |
| **3. Restored Data & Invariants** | Verified `_prisma_migrations` (`6` applied migrations matching snapshot timestamp) + row counts (`4` patients, `1` active admission, `1` occupied bed, `1` bill, `1` payment) + `npm run verify:invariants` | `INVARIANTS OK: 1 occupied bed(s) == 1 active admission(s); 1 bill(s) verified cleanly.` |
| **4. Forward Migration (`6 -> 8`)** | Provisioned `hims_app` / `hims_audit_reader` on restored branch + ran `npx prisma migrate deploy` (`20261217030000` + `20261217040000`) | Applied cleanly with zero conflicts (`exit 0`) |
| **5. Privilege Repeatability & Rollback** | Executed `db:privileges:apply` twice (`0 / 0`), `verify:pg-objects` (`0`), `verify:privileges` (`0`), `rollback-privilege-separation.sql` -> `verify:privileges` expected rejection (`exit 1`), then re-applied `db:privileges:apply` -> `verify:privileges` (`0`) & `verify:invariants` (`0`) | Reproducible idempotent hardening & reversible SQL rollback proven end-to-end |

---

## 2. Recovery Objectives & Free-Tier Operational Constraints

| Metric / Capability | Verified Value on Current Plan (`Neon free_v3`) | Architectural Implication |
| :--- | :--- | :--- |
| **Measured Snapshot Restore Time (Control Plane + Data Ready)** | **`< 60s` (`~5s` branch materialization; `< 70s` incl. full Prisma invariant + migration verification)** | Exceeds typical MVP RTO (`< 15 min` including Vercel `DATABASE_URL` cutover if promoted cleanly) |
| **Instant PITR History Window** | **`6 hours` (`history_retention_seconds: 21600`)** | Fine-grained LSN/timestamp point-in-time branching within rolling 6-hour window |
| **Manual Snapshot Quota** | **`1` manual snapshot** per project on Neon Free plan | Pre-upgrade runbooks capture a fresh snapshot *after* validating & rotating the prior checkpoint; enterprise production requires paid Neon tier (`>= 7–30` days PITR & multi-snapshot retention) |
| **RPO (Recovery Point Objective)** | **`< 1s` – `6h` within PITR window**; pre-change snapshot for structural DDL gates | Always verify & promote restored branch before running `finalize` or dropping failed migrations |

---

## 3. Production Recovery Runbook (Branch Promotion vs. SQL Rollback)

1. **Application / Privilege Regression (No Data Loss):**
   - Option A (instant, `<30s`): Restore previous Vercel `DATABASE_URL` environment variable & redeploy (`vercel --prod`) — or run `psql "$MIGRATION_DATABASE_URL" -f prisma/sql/rollback-privilege-separation.sql` if temporary permissive grants are required while debugging.
2. **Database Data / Migration Corruption:**
   - **Never** run `migrate reset` or destructive SQL directly against `production` (`br-snowy-mountain-avv99u0g`).
   - Restore latest clean snapshot or PITR timestamp into a parallel validation branch (`finalize: false`).
   - Verify `npm run verify:pg-objects` and `npm run verify:invariants` on the restored branch.
   - Only after verifying data consistency, finalize restoration (`finalize_branch_restore`) or promote Vercel `DATABASE_URL` (preserving `hims_app` least-privilege grants!).
