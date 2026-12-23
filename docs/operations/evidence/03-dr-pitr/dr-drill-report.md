# Gate 3 (Option A) — Isolated PITR Branch Recovery Drill Report

> **Redaction Notice:** Zero database passwords, connection URIs, API keys, private signing keys, or real patient PHI are stored in this artifact. All data on `production` (`br-snowy-mountain-avv99u0g`) is synthetic.

## 1. Required Artifact Metadata

| Field | Value |
|---|---|
| **Gate / Requirement ID** | `Gate 3 / DR-27-mig (Option A — PITR Branch Recovery)` |
| **Named Owner** | HarshkumarG007 (executed with AI engineering assistant) |
| **Completion Date (IST)** | `2026-12-23` (`10:27:59 IST` – `10:33:45 IST` / `04:57:59Z` – `05:03:45Z`) |
| **Neon Project** | `raspy-fire-63347580` (`us-east-1`, PostgreSQL `18`, Free tier) |
| **Source Branch (Read-Only)** | `production` (`br-snowy-mountain-avv99u0g`, `16` migrations) |
| **Temporary Recovery Branch** | `dr-gate3-20261223` (`br-quiet-frost-avmuehy1`, compute `ep-old-forest-avpgd7x6`) — **deleted and verified absent** |
| **Target Code Revision** | `feat/himss-2-clinical-foundation` @ `fde536a` (`27` migrations; delta = `11`, `#17–#27`) |
| **Objective Evidence Reference** | Local run logs & Neon API responses recorded verbatim below (this file) |
| **Independent Reviewer** | `_Pending_` *(must differ from drill executor before formal Gate 3 sign-off)* |
| **Explicit Verdict (PITR Branch Recovery & `16→27` Upgrade Path)** | **`PASS`** |
| **Explicit Verdict (Snapshot-Based Restoration)** | **`UNVALIDATED`** *(see §6)* |
| **Overall Production Release Verdict** | **`FAIL` (HARD RELEASE HOLD)** — Gates 1, 2, 4, 5, 6 and `AUTH_SECRET` remediation remain open |

---

## 2. Recovery Objectives & Measured Timings (UTC)

| Milestone | Timestamp (UTC) | Elapsed from Start | Notes |
|---|---|---|---|
| **Baseline snapshot read (`production`)** | `2026-12-23T04:56:07Z` | — | Read-only baseline; `applied_migrations=16` |
| **PITR branch recovery point** | `2026-12-23T04:56:06Z` | — | Neon `parent_timestamp` (`parent_lsn: 0/25D6B30`; requested `04:56:07Z`, quantized 1s by Neon) |
| **Restore start** | `2026-12-23T04:57:59.1507449Z` | `0.0s` | Before `Neon/create_branch` |
| **`create_branch` returned** | `2026-12-23T04:58:06Z` | `~6.8s` | `br-quiet-frost-avmuehy1` (`current_state: init`, `pending_state: ready`) |
| **Baseline SQL ready (`ready_utc`)** | `2026-12-23T04:58:16.467314Z` | **`~17.3s`** | **Measured Restore-to-Ready RTO ≈ `17s`** |
| **Migrations `#17–#27` + `migrate status` + `apply-privilege-separation.ts`** | Started `04:58:55Z` (first try `P1001` at `04:58:49Z` on cold compute) | — | Exit `0`; applied `11` migrations + least-privilege matrix without `--create-local-roles` |
| **5 DB verification scripts + streaming Ed25519 export + offline & tamper verify** | Completed `2026-12-23T05:01:59.3271526Z` | **`240.2s` (`4m 00.2s`)** | **Measured Total Restore-to-Verified RTO ≈ `4m 0s`** *(conservative; includes interactive waits between commands)* |
| **Temp branch deleted (`delete_branch`)** | `2026-12-23T05:03:17Z` | — | `pending_state: storage_deleted` |
| **Post-delete verification (`list_branches`, `list_snapshots`, prod `run_sql`)** | `2026-12-23T05:03:45.163157Z` | — | `4` branches remain; `snap-fancy-fire-avkssov1` intact; `production` unchanged |

- **Measured RPO (PITR):** **`0s`** against recovery point `2026-12-23T04:56:06Z` (`parent_lsn: 0/25D6B30`). Latest committed write on `production` was `2026-12-19 18:31:58.468` (synthetic demo data).
- **Platform Limit:** Neon Free tier PITR history window is `6h`. Continuous longer-window recovery requires scheduled snapshots / paid tier (Gate 4 `E-M18`).

---

## 3. Baseline vs. Post-Cleanup Parity (`production` Untouched)

| Metric | `production` Baseline | `dr-gate3-20261223` Pre-Upgrade | `production` Post-Cleanup (`05:03:45Z`) | Match? |
|---|---|---|---|---|
| `TimeZone` | `GMT` | `GMT` | `GMT` | YES |
| `applied_migrations` | `16` | `16` | `16` | YES |
| `patients` | `4` | `4` | `4` | YES |
| `bills` | `1` | `1` | `1` | YES |
| `audit_logs` | `34` | `34` | `34` | YES |
| `audit_exports` | `8` | `8` | `8` | YES |
| `max_audit_ts` | `2026-12-19 18:31:58.468` | `2026-12-19 18:31:58.468` | `2026-12-19 18:31:58.468` | YES |
| Roles present | `neondb_owner`, `hims_app`, `hims_audit_reader` | `neondb_owner`, `hims_app`, `hims_audit_reader` | *(unchanged)* | YES |

---

## 4. Forward Migration (`#17–#27`) & Privilege Separation Output (`dr-gate3-20261223`)

Safety guard verified host matched `^ep-old-forest-avpgd7x6\.` before running any DDL. First connection attempt failed transiently with `P1001` (compute wake); immediate retry succeeded (`exit 0`):

```text
TARGET_HOST=ep-old-forest-avpgd7x6.c-11.us-east-1.aws.neon.tech
27 migrations found in prisma/migrations

Applying migration `20261220000000_multi_tenant_rls_foundation`
Applying migration `20261221000000_opd_scheduling_capacity_foundation`
Applying migration `20261222000000_opd_token_queue_engine`
Applying migration `20261223000000_slice_d_patient_access`
Applying migration `20261224000000_slice_e_clinical_safety_waitlist`
Applying migration `20261225000000_phase17_1_hardening`
Applying migration `20261226000000_phase17_2_audit_remediation`
Applying migration `20261227000000_phase17_3b_audit_integrity_v2`
Applying migration `20261228000000_phase17_3c_cross_org_user_check`
Applying migration `20261229000000_phase17_3d_otp_consent_hardening`
Applying migration `20261230000000_batch_e2_active_doctor_and_hygiene`

All migrations have been successfully applied.
Database schema is up to date!
PRIVILEGES APPLIED: Least-privilege matrix enforced on host 'ep-old-forest-avpgd7x6.c-11.us-east-1.aws.neon.tech' db 'neondb'.
```

`apply-privilege-separation.ts` ran **without** `--create-local-roles`, matching the required production cutover command (note: `.github/workflows/ci.yml` `release` job omits this script).

---

## 5. Verification Scripts & Offline Ed25519 Audit Export (`exit 0`)

### 5.1 Five Database Verification Checks

1. **`prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`**
   ```text
   No difference detected.
   ```
2. **`npm run verify:pg-objects`**
   ```text
   PG_OBJECTS OK: 3 partial unique indexes, 4 security/identity indexes, 7 Gate 3 performance indexes, 54 tenant unique/composite indexes, 37 ENABLE+FORCE RLS tables with policies, 2 payment idempotency indexes, 88 CHECK constraints, 21 sequences (headroom through 2035), 16 pinned DB functions, 13 immutability/chain triggers, 10 append-only grant checks, Audit v2 columns, and nullable ON DELETE SET NULL FKs verified.
   ```
3. **`npm run verify:privileges`**
   ```text
   PRIVILEGES OK: hims_app (38 operational/tenant tables; 10 append-only; 2 deletable; 21 USAGE-only sequences; 12 SECURITY DEFINER helpers; 0 _prisma_migrations) & hims_audit_reader (AuditLog + AuditExport SELECT-only, 0 functions) verified.
   ```
4. **`npm run verify:invariants`**
   ```text
   INVARIANTS OK: 1 occupied bed(s) == 1 active admission(s); 1 bill(s); 34 AuditLog hash(es) (v1=34, v2=0, hwm=34); 8 COMPLETE AuditExport checkpoint(s); 37 forced-RLS tables; 13 enabled triggers; Phase 17/17.1/17.2 domain & tenant checks clean.
   ```
5. **`npm run audit:verify:exports`**
   ```text
   AUDIT EXPORTS RECONCILED OK: verified 8 COMPLETE export checkpoint(s).
   ```

### 5.2 Streaming `hims_audit_reader` Ed25519 Export, Zero-DB Offline Verify & Negative Tamper Check

Invoked via `npx tsx scripts/export-audit-logs.ts` and `npx tsx scripts/verify-audit-export.ts` (all `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `AUDIT_EXPORT_DATABASE_URL`, and `PG_TEST_DATABASE_URL` env vars cleared prior to offline verify; temp output dir deleted in `finally`):

```text
AUDIT EXPORT OK: exportId=audit-4fc3a7e0-e3b9-40c9-bd31-ed47d4862996 role=hims_audit_reader records=34 sig=ed25519 keyId=hims-audit-deb233b1133e lastHash=1a51b72adb4570d7c4271d65ebef81ca85cf0f5f88f7c0f5a25f9ce7035a4c44
AUDIT VERIFY OK: exportId=audit-4fc3a7e0-e3b9-40c9-bd31-ed47d4862996 level=signed verifiedRecords=34 firstHash=9cf0ba0a985b6ae05477398dcb32569b9de2ff0cee0d400538263002661ddc84 lastHash=1a51b72adb4570d7c4271d65ebef81ca85cf0f5f88f7c0f5a25f9ce7035a4c44 recordsSha256=4fb36c7e24d1157e5bd21f4094f85f0948a85b3a9fb790c481b9a87cc939ddca
AUDIT VERIFY FAILED:
  - RECORDS_DIGEST_MISMATCH: expected 4fb36c7e24d1157e5bd21f4094f85f0948a85b3a9fb790c481b9a87cc939ddca, computed 8754301e90929c324d4f635f31b0eaabe7d6a302e2de88e2b3c4d94f4bc6fccf
  - RECORD_COUNT_MISMATCH: manifest expects 34, JSONL has 35
  - MALFORMED_JSONL: line 35 is not valid JSON
TAMPER_CHECK_PASSED_EXIT_NONZERO
VERIFY_END_UTC=2026-12-23T05:01:59.3271526Z
```

---

## 6. Post-Drill Cleanup Verification

- **Deleted branch:** `br-quiet-frost-avmuehy1` (`dr-gate3-20261223`) → `pending_state: "storage_deleted"` at `2026-12-23T05:03:17Z`.
- **`Neon/list_branches` after deletion (`4` branches remaining; `br-quiet-frost-avmuehy1` absent):**
  - `production` (`br-snowy-mountain-avv99u0g`, `primary: true`, `default: true`, `protected: false`)
  - `himss2-dev` (`br-lucky-queen-avvzdh6e`, `parent_id: br-snowy-mountain-avv99u0g`)
  - `audit-staging` (`br-wild-block-av7xfwnw`, `parent_id: br-snowy-mountain-avv99u0g`)
  - `pre-increment2-20261219` (`br-nameless-term-avvzptk9`, `parent_id: br-snowy-mountain-avv99u0g`)
- **`Neon/list_snapshots` after deletion (`1` snapshot preserved untouched):**
  - `snap-fancy-fire-avkssov1` (`pre-r4-audit-export-reader-grant`, `timestamp: 2026-12-18T09:38:09Z`, `lsn: 0/2345B80`, `manual: true`, `full_size: 34291712`)

---

## 7. Explicit Disclaimers, Residual Risks & Outstanding Items

1. **Snapshot-based restoration is `UNVALIDATED`:** Attempting `create_snapshot` returned **`HTTP 422 snapshots limit exceeded`** because the Neon Free tier allows `1/1` snapshot, currently occupied by `snap-fancy-fire-avkssov1` (`2026-12-18`, ~4.8 days stale). Per owner directive (Option A), `snap-fancy-fire-avkssov1` was **not** deleted. Snapshot-based restore validation and automated schedules require upgrading / configuring Gate 4 (`E-M18`).
2. **Gate 4 (`E-M18`) blocker confirmed:** `production` (`br-snowy-mountain-avv99u0g`) still reports `protected: false` and no automated snapshot schedule.
3. **PowerShell 5.1 `--` invocation quirk:** Running `npm run audit:export -- --org-id ...` in Windows PowerShell 5.1 dropped `--` before forwarding args to `npm`, causing `Error: Explicit tenant scope required`. Direct `npx tsx scripts/export-audit-logs.ts ...` and `npx tsx scripts/verify-audit-export.ts ...` worked cleanly. (Runbooks should note `npx tsx` on PowerShell 5.1.)
4. **Transient `P1001` on cold Neon compute:** First `prisma migrate deploy` hit `P1001` immediately after branch creation; production cutover runbooks should include a lightweight readiness query before running migrations.
5. **Scope not covered by this DB-only drill:**
   - Restored-branch web-app smoke test was not executed (Preview app `dpl_kSXJgSdgmkMWmFP2WwHbcuQurGWN` was already verified on `himss2-dev` at `27` migrations in [preview-db-isolation.md](../00-containment/preview-db-isolation.md)).
   - Formal human walkthrough of `DOWNTIME_PROCEDURE.md` remains pending before any real cutover.
   - Independent reviewer sign-off is `_Pending_`.
6. **Hygiene note:** During the drill, an owner/reader password for the now-deleted temp branch passed through tool context; since `dr-gate3-20261223` inherited roles from `production`, consider rotating `hims_audit_reader` / `hims_app` / `neondb_owner` passwords as part of pre-launch secret hygiene (alongside pending Vercel `AUTH_SECRET` rotation).
7. **Does NOT authorize production release:** Gates 1 (VAPT), 2 (TRAI-DLT / WhatsApp & cron), 4 (Neon `E-M18` & SIEM), 5 (India `ap-south-1` & DPDP Act 2023), and 6 (practicing clinician sign-off on `CH-01`–`CH-07`; plus `CH-08`–`CH-17` for Phase 18+) remain open. PR `#1` (`fde536a`) and PR `#2` (`dd32da9`) remain strictly **Draft**.
