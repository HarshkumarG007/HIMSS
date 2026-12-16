# 06 — Database & Financial Integrity Assessment

**Verified Scope:** Prisma schema, `2` PostgreSQL migrations, `check-invariants.ts`, `money.ts`, `db-locks.ts`, and real-PostgreSQL concurrency/boundary tests on Neon `audit-staging` (`br-wild-block-av7xfwnw`).

---

## 1. Structural Database Safeguards Verified

| Control | Location | Observed Proof |
|---|---|---|
| **Foreign Key Integrity (`RESTRICT`)** | [20261215000000_init/migration.sql](file:///c:/Users/Lenovo/Downloads/HIMSS/prisma/migrations/20261215000000_init/migration.sql) | All clinical/billing FKs forbid accidental deletion of referenced parents. |
| **Partial Unique Indexes** | Same (`L431–441`) | `uniq_doctor_active_appointment_slot`, `uniq_active_admission_bed`, `uniq_active_admission_patient`. |
| **12 Financial & Discharge SQL `CHECK` Constraints** | [20261216000000_financial_check_constraints/migration.sql](file:///c:/Users/Lenovo/Downloads/HIMSS/prisma/migrations/20261216000000_financial_check_constraints/migration.sql) | **Verified (`DB-01`):** Direct raw SQL negative `Payment` (`-100`) and invalid `Bill.balancePaise` (`-500`) both raised PostgreSQL check violations (`2/2` blocked). |
| **Integer Paise & String Decimals** | [money.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/lib/money.ts) | `Math.floor((taxablePaise * taxRateBps + 5000) / 10000)` verified at boundary (`99999` paise @ `5%` -> `5000` tax, total `104999`, `SB-04`); `rupeesToPaise` / `percentToBps` reject float drift & `>2` decimals. |
| **Canonical Lock Hierarchy (`Bill->Admission->Bed`)** | [db-locks.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/lib/db-locks.ts) | Enforced across billing, payment, and discharge services. |

---

## 2. Real-PostgreSQL Concurrency & Boundary Results (`audit-staging`)

| Test ID | Scenario Executed | Observed Outcome | Status & Root Cause |
|---|---|---|---|
| **CC-01** | `10` concurrent `POST /api/appointments` (same doctor + slot) | `1`× `201`, `9`× `409` | **PASS** |
| **CC-02** | `8` concurrent `POST /api/admissions` targeting `1` available bed (`GW-101`) | `1`× `201`, `5`× `409`, **`2`× `500 INTERNAL_ERROR`** | **FAIL (`R-10`):** Queue behind `lockBedForUpdate` exceeded `20s` Prisma tx timeout (`P2028`) across WAN latency |
| **CC-03** | `5` concurrent full-balance payments on `BILL` | `1`× `201`, `4`× `409/422` | **PASS** (`lockBillForUpdate` prevented double settlement) |
| **CC-04** | `2` concurrent `POST /api/discharges` on settled admission | `1`× `201`, `1`× `409` | **PASS** |
| **SB-06** | Simultaneous `POST /api/bills/[id]/items` + `POST /api/discharges` | Item `201` + Discharge `409`; post-discharge item `409` | **PASS** (`Bill -> Admission -> Bed` lock serialized cleanly) |
| **SB-04** | `PATCH /api/bills/[id]` with `discountPaise > subtotalPaise` | **Returned `500 INTERNAL_ERROR`** (`zeroPay=400`, `negPay=400`, `overPay=422`) | **FAIL (`R-12`):** Intermediate `tx.bill.update` tripped SQL `Bill_discount_bounds` before `recalculateBillInTx` ran |
| **SB-07 / DB-03** | Full invariant check after all stress bursts | `occBeds == activeAdm`; `0` divergent bills (`badBills=0`) | **PASS** (Zero financial or bed state corruption) |
| **DB-02** | Direct SQL `UPDATE "AuditLog"` | **Succeeded (`mutable=true`)** | **FAIL (`R-07`):** No PostgreSQL immutability trigger on `"AuditLog"` |

---

## 3. Financial Precision Edge Notes

- Monetary columns (`subtotalPaise`, `grandTotalPaise`, `amountPaidPaise`, `balancePaise`) use `INT4` (max `₹2,14,74,836.47`). Single line items cap at `₹10,00,000` (`100000000` paise) and qty `1000`; extremely large multi-item bills (`>214` items at max price) could overflow 32-bit `INT4` unless guarded in `calculateBillTotals`.
- `recalculateBillInTx` serves as single source of truth; fix for `R-12` eliminates direct unvalidated `discountPaise`/`taxRateBps` updates prior to `calculateBillTotals`.
