# Reliable Idempotent Payment Processing (`PAYMENT_IDEMPOTENCY.md`)

**Milestone:** HIMSS Phase 1 — Milestone 01  
**Endpoint:** `POST /api/bills/[id]/payments` ([route.ts](../../src/app/api/bills/%5Bid%5D/payments/route.ts))  
**Service:** [`recordPaymentWithStatus`](../../src/services/billing-service.ts)  
**Migration:** [`20261217030000_payment_idempotency`](../../prisma/migrations/20261217030000_payment_idempotency/migration.sql)

---

## 1. Problem Addressed

Before Milestone 01, `Bill` row locking (`SELECT ... FOR UPDATE`) stopped **full-balance** double overpayments (`CC-03`), **but** network timeouts or double-clicks retrying a **partial** payment (for example, `₹500.00` retried on a `₹1,500.00` open balance) could record two distinct `₹500.00` charges cleanly without hitting `balancePaise < 0`.

Milestone 01 enforces **exactly-once financial side effects per `(billId, idempotencyKey)`** across retries, concurrent bursts, and transaction rollbacks.

---

## 2. Data Model & PostgreSQL Guarantees

Added nullable columns onto `Payment` cleanly without modifying historical rows:

| Schema Object | Definition / Purpose |
| :--- | :--- |
| `Payment.idempotencyKey` (`VARCHAR(128)`) | Client-supplied key (from `Idempotency-Key` HTTP header or request body). Normalized/validated via `idempotencyKeySchema` (`8–128` chars, `^[A-Za-z0-9._:-]+$`). |
| `Payment.requestHash` (`VARCHAR(64)`) | Hex SHA-256 of canonical `[billId, amountPaise, mode, reference.trim()]` detecting key reuse across differing payment payloads. |
| `Payment_billId_idempotencyKey_key` | PostgreSQL `UNIQUE` index on `("billId", "idempotencyKey")`. Multiple `NULL` keys remain distinct for backward compatibility while non-null keys are strictly unique per bill. |
| `Payment_idempotency_key_len` | SQL `CHECK` rejecting keys shorter than `8` chars, over `128` chars, or containing whitespace. |
| `Payment_request_hash_present` | SQL `CHECK` requiring a `64`-char `requestHash` whenever `idempotencyKey IS NOT NULL`. |

### Retention Policy & Scoping Guarantees

- **Permanent ledger-tied retention (zero TTL expiration):** `idempotencyKey` and `requestHash` live directly on the financial `Payment` record rather than in an ephemeral cache or auto-pruned TTL table. A payment key stays active for the entire retention lifetime of the ledger row, preventing silent duplicate charges if delayed mobile/webhook retries arrive hours or days after initial capture.
- **Scoped uniqueness (`[billId, idempotencyKey]`):** Scoping uniqueness per bill prevents an unrelated bill's client retry token from falsely colliding across bills, while binding `billId` inside `computePaymentRequestHash` still catches accidental cross-bill key reuse when payload hashes differ.
- **Nullable backward compatibility:** PostgreSQL standard `UNIQUE` indexes treat `NULL` values as distinct, so legacy or non-keyed rows with `"idempotencyKey" IS NULL` coexist cleanly on the same bill without violating uniqueness.

---

## 3. Execution Flow & Consistency Matrix

```mermaid
flowchart TD
    Req["POST /api/bills/:id/payments<br/>Header: Idempotency-Key"] --> Lock["withTransaction: SELECT Bill FOR UPDATE"]
    Lock --> Exists{"Existing (billId, key)<br/>in Payment?"}
    Exists -->|"Yes, requestHash matches"| Replay["200 OK · Idempotency-Replayed: true<br/>No new Payment or AuditLog"]
    Exists -->|"Yes, requestHash differs"| Conflict["409 IDEMPOTENCY_CONFLICT"]
    Exists -->|"No"| Validate["Verify balance > 0 & amount <= balance"]
    Validate -->|"Fail / DB Error"| Rollback["TX ROLLBACK · Key stays unconsumed for retry"]
    Validate -->|"Pass"| Commit["INSERT Payment + AuditLog + recalc Bill -> 201 Created"]
```

| Scenario | Database Behavior | HTTP Outcome | Side Effects |
| :--- | :--- | :--- | :--- |
| **Fresh payment with key `K`** | `Bill FOR UPDATE` -> `Payment` inserted -> `recalculateBillInTx` -> `COMMIT` | `201 Created` (`{ bill }`) | `1` `Payment`, `1` `AuditLog` |
| **Retry after committed partial payment (`K`)** | Finds `(billId, K)` -> `requestHash` matches | `200 OK` (`Idempotency-Replayed: true`, `{ bill, idempotentReplay: true }`) | `0` extra `Payment` or `AuditLog` |
| **Retry after committed final settlement (`balancePaise == 0`)** | Idempotency check runs **before** `balancePaise <= 0` check -> replays committed bill | `200 OK` (`Idempotency-Replayed: true`) | `0` false errors, `0` duplicate charges |
| **`10`-way simultaneous burst with same `K`** | Requests serialize at `Bill FOR UPDATE`; `1st` commits, `2nd..10th` hit `findUnique` | `1× 201`, `9× 200 Replay`, `0× 500/409` | Exactly `1` `Payment` committed |
| **Same `K` reused with different amount/mode/ref** | Finds `(billId, K)` -> `requestHash !== existing.requestHash` | `409 IDEMPOTENCY_CONFLICT` | Ledger untouched |
| **Retry after TX failure / `422` overpayment / crash** | Prior TX rolled back; `(billId, K)` never persisted -> retry runs fresh | Prior failure error, then `201 Created` once valid | Clean recovery with zero stuck lock keys |

---

## 4. Client Lifecycle ([billing/[id]/page.tsx](../../src/app/(dashboard)/billing/%5Bid%5D/page.tsx))

- `handleRecordPayment` anchors an attempt key (`pay_${crypto.randomUUID()}`) to the input fingerprint `[billId, amountInr, mode, reference]` inside `payAttemptKeyRef`.
- If a submission fails transiently (network drop / `5xx`), resending without editing inputs automatically transmits the **identical `Idempotency-Key`**.
- Changing any payment field or receiving a `2xx` confirmation clears/rotates the key so legitimate subsequent repeat payments (for example, two distinct `₹500` installments) generate distinct keys cleanly.

---

## 5. Verification Evidence

- **Unit & Route Matrix ([`tests/unit/payment-idempotency.test.ts`](../../tests/unit/payment-idempotency.test.ts)):** Header/body key validation, SHA-256 request fingerprint checks, `201` vs `200` `Idempotency-Replayed: true`, header/body mismatch (`400`), and payload tamper (`409 IDEMPOTENCY_CONFLICT`).
- **Deterministic Timeout-Recovery Matrix ([`tests/unit/payment-timeout-recovery.test.ts`](../../tests/unit/payment-timeout-recovery.test.ts)):** Simulates Prisma `P2028` transaction-timeout failures across already-committed recovery (`replayed: true`), differing-payload tamper (`409 IDEMPOTENCY_CONFLICT`), and aborted-timeout safe client retries (`1` payment committed).
- **Real PostgreSQL Verification ([`tests/pg/payment-idempotency.pg.test.ts`](../../tests/pg/payment-idempotency.pg.test.ts)):** Exercises sequential partial & settled replays, distinct-key multiple partial installments, `10`-way parallel identical bursts (`runWithBarrier`), cross-bill isolation, lock-timeout/rollback retry recovery, nullable legacy row coexistence, and raw SQL `23505`/`23514` constraint enforcement.
- **Catalog Verification ([`scripts/verify-pg-objects.ts`](../../scripts/verify-pg-objects.ts)):** Asserts `Payment_billId_idempotencyKey_key`, `Payment_idempotency_key_len`, and `Payment_request_hash_present` on CI and staging/production migrations.
