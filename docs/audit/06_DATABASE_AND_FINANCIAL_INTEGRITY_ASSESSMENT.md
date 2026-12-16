# 06 — Database & Financial Integrity Assessment

**Verified Scope:** Prisma schema, `3` PostgreSQL migrations, `check-invariants.ts`, `money.ts`, `db-locks.ts`, and real-PostgreSQL concurrency/boundary tests on Neon `audit-staging` (`br-wild-block-av7xfwnw`).

---

## 1. Structural Database Safeguards Verified

| Control | Location | Observed Proof |
|---|---|---|
| **Foreign Key Integrity (`RESTRICT`)** | [20261215000000_init/migration.sql](file:///c:/Users/Lenovo/Downloads/HIMSS/prisma/migrations/20261215000000_init/migration.sql) | All clinical/billing FKs forbid accidental deletion of referenced parents. |
| **Partial Unique Indexes** | Same (`L431–441`) | `uniq_doctor_active_appointment_slot`, `uniq_active_admission_bed`, `uniq_active_admission_patient`. |
| **12 Financial & Discharge SQL `CHECK` Constraints** | [20261216000000_financial_check_constraints/migration.sql](file:///c:/Users/Lenovo/Downloads/HIMSS/prisma/migrations/20261216000000_financial_check_constraints/migration.sql) | **Verified (`DB-01`):** Direct raw SQL negative `Payment` (`-100`) and invalid `Bill.balancePaise` (`-500`) both raised PostgreSQL check violations (`2/2` blocked); `api-response.ts` maps `P2004 -> 422`. |
| **Append-Only `AuditLog` Trigger & Auth Schema** | [20261216100000_auth_audit_security_hardening/migration.sql](file:///c:/Users/Lenovo/Downloads/HIMSS/prisma/migrations/20261216100000_auth_audit_security_hardening/migration.sql) | **Verified (`DB-02`, `task-2219`):** Trigger `trg_audit_log_immutable` rejects raw SQL `UPDATE` and `DELETE` on `"AuditLog"` (`hims.allow_audit_purge` enabled only inside local `reset-demo.ts` single transaction). Adds `User.sessionVersion` & `LoginAttempt`. |
| **Integer Paise & String Decimals** | [money.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/lib/money.ts) | `Math.floor((taxablePaise * taxRateBps + 5000) / 10000)` verified at boundary (`99999` paise @ `5%` -> `5000` tax, total `104999`, `SB-04`); `rupeesToPaise` / `percentToBps` reject float drift & `>2` decimals. |
| **Canonical Lock Hierarchy (`Bill->Admission->Bed` + `NOWAIT`)** | [db-locks.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/lib/db-locks.ts) | `lockBillForUpdate` / `lockAdmissionForUpdate` / `lockBedForUpdate`, plus non-blocking `lockBedNowait` (`FOR UPDATE NOWAIT` mapping `55P03`) in `createAdmission`. |

---

## 2. Real-PostgreSQL Concurrency & Boundary Results (`audit-staging` — Post-Stage D)

| Test ID | Scenario Executed | Observed Outcome (Post-Stage D `task-2219`) | Status |
|---|---|---|---|
| **CC-01** | `10` concurrent `POST /api/appointments` (same doctor + slot) | `1`× `201`, `9`× `409` | **PASS** |
| **CC-02 (`R-10`)** | `8` concurrent `POST /api/admissions` targeting `1` available bed | **`1`× `201`, `7`× `409`, `0`× `500`** | **PASS (`R-10` Resolved via `lockBedNowait` + CAS)** |
| **CC-03** | `5` concurrent full-balance payments on `BILL` | `1`× `201`, `4`× `409/422` | **PASS** (`lockBillForUpdate` prevented double settlement) |
| **CC-04** | `2` concurrent `POST /api/discharges` on settled admission | `1`× `201`, `1`× `409` | **PASS** |
| **SB-06** | Simultaneous `POST /api/bills/[id]/items` + `POST /api/discharges` | Mutual exclusion (`409`); post-discharge item `409` | **PASS** |
| **SB-04 (`R-12`)** | `PATCH /api/bills/[id]` with `discountPaise > subtotalPaise` | **`422 DISCOUNT_EXCEEDS_SUBTOTAL`** (`0`× `500`) | **PASS (`R-12` Resolved via `recalculateBillInTx`)** |
| **DB-02 (`R-07`)** | Direct SQL `UPDATE "AuditLog"` and `DELETE FROM "AuditLog"` | **Both blocked by `trg_audit_log_immutable`** | **PASS (`R-07` Resolved)** |
| **SB-07 / DB-03** | Full invariant check after all stress bursts | `occBeds=2 == activeAdm=2`; `bills=3`, `badBills=0` | **PASS** |

---

## 3. Financial Precision Edge Notes

- Monetary columns (`subtotalPaise`, `grandTotalPaise`, `amountPaidPaise`, `balancePaise`) use `INT4` (max `₹2,14,74,836.47`). Single line items cap at `₹10,00,000` (`100000000` paise) and qty `1000`; extremely large multi-item bills (`>214` items at max price) could overflow 32-bit `INT4` unless guarded in `calculateBillTotals`.
- `recalculateBillInTx` serves as single source of truth; fix for `R-12` eliminates direct unvalidated `discountPaise`/`taxRateBps` updates prior to `calculateBillTotals`.
