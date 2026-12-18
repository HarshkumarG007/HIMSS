# HIMSS Portal — Portfolio Showcase, LinkedIn & Outreach Copy

> Use any section below once your walkthrough video link is inserted cleanly into `[INSERT_WALKTHROUGH_VIDEO_URL]`. All technical figures are grounded directly in verified test runs, SQL migrations, and benchmark telemetry.

---

## 1. LinkedIn Launch Post (Grounded Technical Storytelling)

Most hospital software demos look good in a browser until two staff members click "Admit" on the same bed, retry a slow UPI payment twice, or inspect an API response as another doctor.

I built **HIMSS Portal** (Next.js 16 · TypeScript · Prisma 6 · Neon PostgreSQL 18) to treat clinical and billing invariants as **database-enforced guarantees** rather than UI conventions:

- **Concurrency & Idempotency:** PostgreSQL partial unique indexes prevent double-booked OPD slots and concurrent inpatient admissions; `FOR UPDATE NOWAIT` fails conflicting bed races in milliseconds (`0` timeouts); scoped `(billId, idempotencyKey)` keys + SHA-256 request hashes keep partial/timeout payment retries retry-safe; and migrating patient/bill counters to lock-free PostgreSQL `SEQUENCE`s cut `50`-VU lock waits by `90%` (`30 -> 3`) and `p99` tail latency `4.5×` (`1,195ms -> 264ms`).
- **Least-Privilege Runtime & Offline Tamper-Evident Audit:** Runtime traffic connects strictly as `hims_app` (zero DDL, zero `_prisma_migrations`, `INSERT`/`SELECT`-only on `AuditLog`/`Payment`/`Consultation`/`Discharge`, `USAGE`-only on sequences), paired with a read-only `hims_audit_reader` exporter generating SHA-256 hash-chained & externally `Ed25519`-signed audit bundles verified completely offline.
- **Verification Discipline:** `110` fast unit/integration tests + `40` unmocked PostgreSQL tests (exercising real triggers, `CHECK` constraints, advisory locks, and role denials on CI `postgres:18` and Neon staging), plus an isolated `10 -> 150` VU Performance Laboratory and live Vercel bundle optimization (`-79.3%` deployment Function Storage).

*Disclaimer: Uses synthetic demonstration data only — not for real PHI or clinical use.*

- Live App: https://himss-portal.vercel.app
- Source & Architecture Case Study: https://github.com/HarshkumarG007/HIMSS
- Walkthrough Video: [INSERT_WALKTHROUGH_VIDEO_URL]

---

## 2. Short Portfolio Project Blurb (for `HARSH-LAB` / Resume)

**HIMSS Portal — Transaction-Safe Hospital Information Management System**
Engineered a modular monolith (Next.js 16, TypeScript, Prisma 6, Neon PostgreSQL 18) modeling the complete clinical & revenue cycle (UHID registration -> OPD -> Consultation -> Bed Allocation -> Integer-Paise Billing -> Audited Discharge). Enforced `14` SQL `CHECK` constraints, `3` partial unique indexes, `FOR UPDATE NOWAIT` lock ordering, retry-safe payment `Idempotency-Key`s, lock-free `SEQUENCE` allocation (`4.5×` lower `p99` latency under load), three-role PostgreSQL privilege separation (`hims_app` / `hims_audit_reader` / `neondb_owner`), offline `Ed25519` hash-chained `AuditLog` exports, and `150` automated tests (`110` Vitest + `40` unmocked PostgreSQL tests) in GitHub Actions CI.

---

## 3. Concise Engineering / Recruiter Outreach Note

```text
Subject: Systems / Full-Stack Case Study: HIMSS Portal (PostgreSQL Concurrency, Privilege Separation & Load Benchmarks)

Hi [Name],

I recently wrapped up an engineering project — HIMSS Portal (https://himss-portal.vercel.app | https://github.com/HarshkumarG007/HIMSS) — built with Next.js 16, TypeScript, Prisma 6, and PostgreSQL 18 to explore real-world transactional correctness rather than CRUD alone.

Three concrete engineering details you might find interesting:
1. Real Concurrency & Financial Guarantees: Partial unique indexes + FOR UPDATE NOWAIT + integer-paise math + SHA-256 scoped payment idempotency + lock-free PostgreSQL sequences (measured via a local 10->150 VU lab harness).
2. Defense-in-Depth PostgreSQL Security: Three separated database roles (runtime hims_app cannot UPDATE/DELETE AuditLog/Payment or rewind sequences) plus offline Ed25519-signed SHA-256 hash-chained audit verification.
3. Empirical Verification: 150 automated tests including 40 unmocked PostgreSQL tests running in GitHub Actions against postgres:18, executed Neon snapshot DR drills, and documented threat boundaries (`docs/interview/ARCHITECTURE_INTERVIEW_GUIDE.md` covers 50 source-backed Q&As).

Walkthrough video: [INSERT_WALKTHROUGH_VIDEO_URL]

Would love to connect if your team works on reliability-focused full-stack or backend systems.

Best regards,
Harsh Kumar Gupta
LinkedIn: https://www.linkedin.com/in/harshkumarg/
GitHub: https://github.com/HarshkumarG007
Portfolio: https://harsh-lab-one.vercel.app/
```
