# Performance Laboratory & Concurrency Scaling Report (`PERFORMANCE_LAB_REPORT.md`)

**Milestone:** HIMSS Phase 2 — Milestone 04  
**Executed Date:** 2026-12-17 (`18:49:14Z`)  
**Workload Scripts:** [`scripts/perf-lab.ts`](../../scripts/perf-lab.ts) (`npm run perf:local`) · Grafana k6 equivalent [`tests/perf/himss-load.k6.js`](../../tests/perf/himss-load.k6.js)  
**Metrics Engine:** [`src/lib/perf-metrics.ts`](../../src/lib/perf-metrics.ts) (verified by [`tests/unit/perf-metrics.test.ts`](../../tests/unit/perf-metrics.test.ts))

---

## 1. Benchmark Methodology & Isolation Boundaries

- **Target Isolation:** Executed against a compiled Next.js 16.5.1 server (`next start -H 127.0.0.1 -p 3199`) authenticating strictly under restricted runtime identity **`hims_app`** against an isolated ephemeral **PostgreSQL 18.6** instance (`127.0.0.1:55433`, `max_connections = 100`, all `8` Prisma migrations & privilege separation applied). **Production Neon (`br-snowy-mountain-avv99u0g`) and live Vercel (`https://himss-portal.vercel.app`) were never targeted.**
- **Workload Mix (Per Mixed Stepped Stage):** Authenticated `reception@hims.demo` sessions (`Origin` enforced) running `45%` indexed reads (`/api/patients`, `/api/bills`, `/api/appointments`, `/api/dashboard`), `20%` `POST /api/patients`, `20%` `POST /api/appointments`, `10%` `POST /api/bills/:id/payments` with `Idempotency-Key` across `8` sharded bench bills, and `5%` `/api/health`.
- **Stepped Ramping (`10 -> 25 -> 50 -> 100 -> 150` VUs):** Exceeded normal staging targets explicitly into saturation (`150` VUs) to locate concrete concurrency bottlenecks rather than stopping at optimistic numbers.
- **Total Load Generated:** **`24,759` real HTTP requests** (`24,679` mixed stepped + `50`-way payment storm + `30`-way bed `NOWAIT` race).

---

## 2. Empirical Stepped Concurrency Results (`10 -> 150` VUs)

| Stage | VUs | Duration | Total Reqs | Throughput (`RPS`) | `p50` | `p95` | `p99` | `max` | `5xx` Rate | Peak PG Conns (`/100`) | Peak Lock Waits | Deadlocks | Peak Node RSS | Node CPU (`%` cores) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Stage 1** | `10` | `10.01s` | `5,152` | **`514.51`** | `16.01ms` | `35.57ms` | `47.60ms` | `197.11ms` | **`0.00%`** | `24` (`7` active) | `2` | `0` | `408.91 MiB` | `237.08%` |
| **Stage 2** | `25` | `12.03s` | `5,681` | **`472.15`** | `26.45ms` | `209.46ms` | `420.85ms` | `1,275.02ms` | **`0.00%`** | `34` (`19` active) | `16` | `0` | `467.14 MiB` | `222.82%` |
| **Stage 3** | `50` | `12.06s` | `4,998` | **`414.36`** | `51.81ms` | `555.33ms` | `1,195.14ms` | `2,598.64ms` | **`0.00%`** | `37` (`35` active) | `30` | `0` | `453.82 MiB` | `212.21%` |
| **Stage 4** | `100` | `12.16s` | `4,836` | **`397.78`** | `180.91ms` | `690.37ms` | `1,396.52ms` | `3,320.28ms` | **`0.00%`** | `37` (`34` active) | `31` | `0` | `460.99 MiB` | `217.72%` |
| **Stage 5 (Sat)** | `150` | `10.25s` | `4,012` | **`391.35`** | `281.82ms` | `755.64ms` | `1,444.60ms` | `3,369.78ms` | **`0.00%`** | `37` (`36` active) | `31` | `0` | `474.64 MiB` | `224.07%` |

---

## 3. High-Contention Burst Verification (Post-Ramp)

| Contention Scenario | Concurrent Requests | Wall Time | Observed HTTP Outcome | Financial / Bed Integrity |
| :--- | :---: | :---: | :--- | :--- |
| **`50`-Way Identical `Idempotency-Key` Payment Storm** (single bill, ₹1,000) | `50` | `128.15ms` | `1`× `201 Created`, `49`× `200 Replayed`, `0`× `5xx` | `finalAmountPaidPaise = 100000`, `finalBalancePaise = 400000` (strictly `1` payment) |
| **`30`-Way Single-Bed `FOR UPDATE NOWAIT` Race** (`30` fresh patients -> `1` bed) | `30` | `74.26ms` | `1`× `201 Created`, `29`× `409 BED_NOT_AVAILABLE`, `0`× `5xx` | Strictly `1` active admission bound to target bed |

---

## 4. Post-Load Database, Security & Audit Integrity Proof

Immediately after all `24,759` load and contention requests completed cleanly against `127.0.0.1:3199` under `hims_app`:
- **`verify:invariants`:** `INVARIANTS OK: 2 occupied bed(s) == 2 active admission(s); 11 bill(s) verified cleanly.` (`0` financial or bed anomalies).
- **`verify:privileges`:** `PRIVILEGES OK: hims_app (17 operational tables; 5 append-only; 2 deletable; 0 _prisma_migrations) & hims_audit_reader (AuditLog SELECT-only) verified.`
- **Milestone 03 Audit Export & Offline Verify (`hims_audit_reader` -> Zero DB Verify):** `AUDIT VERIFY OK: verifiedRecords=7415` (`recordsSha256=bcad0cdaaf07073c25c72fb11a8764f7fd41ec1a3c1e8354ae925841f1bb0bf0`) with `0` gaps or chain breaks under load.

---

## 5. Observed Bottlenecks & Honest Scaling Boundaries

1. **Prisma Pool Saturation at `37` Connections (`>= 50` VUs):** `peakTotalConnections` plateaued at exactly `37 / 100` across `50`, `100`, and `150` VUs (Prisma Client's local connection pool limit). Above `50` concurrent callers, additional requests queue cleanly behind pool checkout rather than exhausting PostgreSQL, keeping throughput steady at `~391–414 RPS` (`0`× `5xx`) while shifting `p50` linearly from `51.8ms` (`50` VUs) to `281.8ms` (`150` VUs).
2. **`UhidCounter` Row-Lock Serialization (`peakWaitingLocks = 31`):** Concurrent `POST /api/patients` calls all increment the single `UhidCounter(year = 2026)` row inside interactive transactions, creating expected row-lock queuing at `>= 25` VUs (`waitingLocks: 16 -> 30 -> 31`). Replacing table-counter `UPSERT`s with native PostgreSQL `SEQUENCE` (`nextval`) for UHID/bill numbering would eliminate lock wait accumulation on patient registrations without compromising uniqueness.
3. **Auth Check Per Request + CPU Saturation (`~2.2` OS CPU cores, `~475 MiB` peak RSS):** `requireAuth()` queries `User.sessionVersion` per request (`ADR-011`) alongside JSON serialization and Next.js runtime overhead, stabilizing single-node local capacity around `~400–515 RPS`.
4. **Why `10,000` Concurrent Users Is Not Claimed:** These numbers establish single-node compiled local performance (`~391–515 RPS`, `0`× `5xx` up to `150` concurrent VUs) without WAN RTT. Serving `10,000` concurrent real-world users over WAN requires multi-instance Vercel/edge scaling, Neon PgBouncer pool tuning, migrating `UhidCounter`/`BillCounter` from row-locked `UPSERT`s to lock-free `SEQUENCE`s (or batched reservations), and an external multi-region load generator (`k6` cloud/runner).
