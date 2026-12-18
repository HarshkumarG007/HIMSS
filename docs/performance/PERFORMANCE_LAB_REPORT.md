# Performance Laboratory & Concurrency Scaling Report (`PERFORMANCE_LAB_REPORT.md`)

**Milestone:** HIMSS Phase 2 — Milestone 04 + Lock-Free Sequence Optimization (`ADR-021`)  
**Runs:** Baseline (`2026-12-17T18:49:14Z`, row-locked `UhidCounter`/`BillCounter`) vs. Post-Optimization (`2026-12-17T20:54:06Z`, lock-free PostgreSQL `uhid_seq`/`bill_seq`)  
**Workload Scripts:** [`scripts/perf-lab.ts`](../../scripts/perf-lab.ts) (`npm run perf:local`) · Grafana k6 equivalent [`tests/perf/himss-load.k6.js`](../../tests/perf/himss-load.k6.js)  
**Metrics Engine:** [`src/lib/perf-metrics.ts`](../../src/lib/perf-metrics.ts) (verified by [`tests/unit/perf-metrics.test.ts`](../../tests/unit/perf-metrics.test.ts))

---

## 1. Benchmark Methodology & Isolation Boundaries

- **Target Isolation:** Executed against a compiled Next.js 16.5.1 server (`next start -H 127.0.0.1 -p 3199`) authenticating strictly under restricted runtime identity **`hims_app`** against an isolated ephemeral **PostgreSQL 18.6** instance (`127.0.0.1:55433`, `max_connections = 100`, all `9` Prisma migrations & privilege separation applied). **Production Neon (`br-snowy-mountain-avv99u0g`) and live Vercel (`https://himss-portal.vercel.app`) were never targeted.**
- **Workload Mix (Per Mixed Stepped Stage):** Authenticated `reception@hims.demo` sessions (`Origin` enforced) running `45%` indexed reads (`/api/patients`, `/api/bills`, `/api/appointments`, `/api/dashboard`), `20%` `POST /api/patients`, `20%` `POST /api/appointments`, `10%` `POST /api/bills/:id/payments` with `Idempotency-Key` across `8` sharded bench bills, and `5%` `/api/health`.
- **Stepped Ramping (`10 -> 25 -> 50 -> 100 -> 150` VUs):** Deliberately drove past concurrency plateaus into saturation (`150` VUs) to uncover lock-wait accumulation (`UhidCounter`), then verified `ADR-021` (`nextval`) empirically under identical conditions.

---

## 2. Before vs. After Lock-Free Sequence Optimization (`10 -> 150` VUs)

### A. Post-Optimization Results (`uhid_seq` / `bill_seq` via `nextval` — `23,172` Total Reqs)

| Stage | VUs | Duration | Total Reqs | Throughput (`RPS`) | `p50` | `p95` | `p99` | `max` | `5xx` Rate | Peak PG Conns (`/100`) | Peak Active | Peak Lock Waits | Deadlocks | Peak Node RSS |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Stage 1** | `10` | `10.01s` | `3,708` | `370.27` | `23.91ms` | `49.55ms` | `62.77ms` | `214.39ms` | **`0.00%`** | `23` | `5` | **`0`** | `0` | `273.48 MiB` |
| **Stage 2** | `25` | `12.03s` | `5,272` | **`438.42`** | `48.86ms` | **`99.77ms`** | **`117.69ms`** | **`219.38ms`** | **`0.00%`** | `28` | `6` | **`1`** | `0` | `497.72 MiB` |
| **Stage 3** | `50` | `12.05s` | `5,102` | **`423.25`** | `100.76ms` | **`208.30ms`** | **`264.64ms`** | **`379.07ms`** | **`0.00%`** | `37` | **`7`** | **`3`** | `0` | `477.90 MiB` |
| **Stage 4** | `100` | `12.14s` | `4,950` | **`407.78`** | `191.68ms` | **`465.23ms`** | **`696.12ms`** | **`1,417.67ms`** | **`0.00%`** | `37` | **`16`** | **`12`** | `0` | `490.26 MiB` |
| **Stage 5 (Sat)** | `150` | `10.17s` | `4,060` | **`399.33`** | `329.78ms` | **`731.42ms`** | **`1,034.51ms`** | **`1,429.26ms`** | **`0.00%`** | `37` | **`13`** | **`10`** | `0` | `511.85 MiB` |

### B. Measured Delta vs. Original Row-Locked `UhidCounter` Baseline (`24,759` Reqs)

| Metric Compared | Baseline (`UhidCounter` `UPSERT`) | Post-`ADR-021` (`nextval`) | Measured Improvement |
| :--- | :---: | :---: | :--- |
| **`Stage 2 (25 VUs)` Lock Waits / `p99`** | `16` waits · `420.85ms` | **`1` wait** · **`117.69ms`** | **`-93.8%` lock waits** · **`3.58×` lower `p99`** |
| **`Stage 3 (50 VUs)` Lock Waits / Active Conns** | `30` waits · `35` active | **`3` waits** · **`7` active** | **`-90.0%` lock waits** · **`5.0×` fewer blocked queries** |
| **`Stage 3 (50 VUs)` `p95` / `p99` / `max`** | `555.33ms` / `1,195.14ms` / `2,598.64ms` | **`208.30ms`** / **`264.64ms`** / **`379.07ms`** | **`2.67×` `p95`** · **`4.52×` `p99`** · **`6.86×` `max`** |
| **`Stage 4 (100 VUs)` Lock Waits / `p99`** | `31` waits · `1,396.52ms` | **`12` waits** · **`696.12ms`** | **`-61.3%` lock waits** · **`2.01×` lower `p99`** |
| **`Stage 5 (150 VUs)` RPS / `p99` / `max`** | `391.35` RPS · `1,444.60ms` / `3,369.78ms` | **`399.33` RPS** · **`1,034.51ms`** / **`1,429.26ms`** | **`+2.0%` saturation RPS** · **`2.36×` lower `max` tail** |

---

## 3. High-Contention Burst Verification (Post-Ramp)

| Contention Scenario | Concurrent Requests | Wall Time | Observed HTTP Outcome | Financial / Bed Integrity |
| :--- | :---: | :---: | :--- | :--- |
| **`50`-Way Identical `Idempotency-Key` Payment Storm** (single bill, ₹1,000) | `50` | `148.67ms` | `1`× `201 Created`, `49`× `200 Replayed`, `0`× `5xx` | `finalAmountPaidPaise = 100000`, `finalBalancePaise = 400000` (strictly `1` payment) |
| **`30`-Way Single-Bed `FOR UPDATE NOWAIT` Race** (`30` fresh patients -> `1` bed) | `30` | `66.95ms` | `1`× `201 Created`, `29`× `409 BED_NOT_AVAILABLE`, `0`× `5xx` | Strictly `1` active admission bound to target bed |

---

## 4. Post-Load Database, Security & Audit Integrity Proof

Immediately after all `23,172` post-optimization load and contention requests completed cleanly against `127.0.0.1:3199` under `hims_app`:
- **`verify:invariants`:** `INVARIANTS OK: 2 occupied bed(s) == 2 active admission(s); 11 bill(s) verified cleanly.` (`0` financial or bed anomalies).
- **`verify:privileges`:** `PRIVILEGES OK: hims_app (17 operational tables; 5 append-only; 2 deletable; 2 USAGE-only sequences; 0 _prisma_migrations) & hims_audit_reader (AuditLog SELECT-only) verified.`
- **Milestone 03 Audit Export & Offline Verify (`hims_audit_reader` -> Zero DB Verify):** `AUDIT VERIFY OK: verifiedRecords=6962` (`recordsSha256=af9cd1246cf84b605f1fef6e93431b83f86a59a65843d11ac7873c83cde5d47f`) with `0` gaps or chain breaks under load.

---

## 5. Observed Remaining Boundaries

1. **Prisma Pool Cap at `37` Connections (`>= 50` VUs):** `peakTotalConnections` plateaued cleanly at `37 / 100` across `50`, `100`, and `150` VUs. Requests queue smoothly without crashing (`0`× `5xx`), while `p50` increases linearly once saturated.
2. **Remaining Lock Waits (`10–12` at `100–150` VUs):** With single-row `UhidCounter` contention eliminated, remaining lock waits stem strictly from legitimate `Bill FOR UPDATE` serialization across the `8` shared benchmark bills during the `10%` payment write mix and patient-identity advisory locks (`pg_advisory_xact_lock`).
3. **Why `10,000` Concurrent Users Is Still Not Claimed:** Local measurements (`~400–438` RPS, `0%` `5xx`) isolate loopback Node + PG 18.6 without WAN RTT or Neon serverless cold starts. Scaling to `10,000` concurrent WAN users still requires horizontal compute scaling, PgBouncer pool tuning, and distributed multi-region load testing (`k6`).
