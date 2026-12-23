# Gate 4 & 5 — Buyer-Ready Production Deployment Blueprint & Cost Matrix

> **Cost to Prepare:** **₹0** — **provision ONLY after a real hospital signs a pilot or commercial contract**, sized strictly to the buyer's budget, patient volume, and legal requirements.
>
> **Critical Live Catch (`Neon/list_regions`, `2026-12-23`):** **Neon does NOT offer any India region** (`11` regions total; closest is `aws-ap-southeast-1` Singapore). Do **not** upgrade Neon expecting India data residency. Because HIMSS uses **standard PostgreSQL `18` + Prisma + PgBouncer + SQL RLS/triggers** with zero Neon-proprietary lock-in, deploy customer production databases onto an **India-region PostgreSQL `18` host** below.

---

## 1. India-Residency PostgreSQL `18` & App Hosting Options

| Option | Best Fit | Database Host (`India`) | App Runtime (`India`) | Pooling & Backups | Trade-Offs |
|---|---|---|---|---|---|
| **A. AWS Managed Cloud** | Mid/large hospital or multi-site SaaS | **RDS / Aurora PostgreSQL `18`** (`ap-south-1` Mumbai; Multi-AZ for HA) | ECS Fargate / App Runner / EKS **or** Vercel Pro (`bom1` Mumbai) | RDS Proxy / PgBouncer, automated `7–35d` PITR + snapshots, KMS at rest, private VPC | Strongest `ap-south-1` S3 Object-Lock + KMS `Ed25519` + CloudWatch integration |
| **B. GCP Managed Cloud** | Hospital already on Google Workspace/GCP | **Cloud SQL PostgreSQL `18`** (`asia-south1` Mumbai; HA regional) | Cloud Run (`asia-south1`) | Built-in/PgBouncer, `7–35d` PITR, CMEK | Clean serverless container scaling + low ops |
| **C. Azure Managed Cloud** | Enterprise / Microsoft-aligned hospital | **Azure DB for PostgreSQL Flexible Server** (`Central India`) | Azure Container Apps / App Service (`Central India`) | Built-in PgBouncer, geo-redundant backups, Private Link | Good AD/Entra SSO fit |
| **D. Hospital On-Premises VPC** | Strict sovereignty / unreliable internet / government | **Dedicated PG `18` Primary + Streaming Replica** (Linux VM/bare-metal, LUKS disk encryption) | Docker Compose / K8s Node.js container + Nginx/Caddy TLS | PgBouncer transaction mode, `pgBackRest` encrypted off-host WAL + snapshots | Zero cloud egress fees; hospital owns hardware, UPS, NTP, and patching |

*Note on Vercel Hobby:* Current `HarshKumarG · Hobby` tier is **non-commercial**. Commercial deployments must use **Vercel Pro/Enterprise** (`bom1` Mumbai function region + DPA) **or** self-hosted Docker/containers in the buyer's India VPC.

---

## 2. Target Production Architecture (`ap-south-1` Reference — Zero Single-Point-of-Failure)

```mermaid
flowchart LR
  U["Hospital Staff / Kiosk / Patient"] --> WAF["TLS 1.3 + WAF + Bot Protection (Cloudflare / AWS WAF)"]
  WAF --> APP["HIMSS Next.js Runtime (bom1 / ap-south-1, non-owner hims_app)"]
  APP --> POOL["PgBouncer / RDS Proxy (transaction mode)"]
  POOL --> DB["PostgreSQL 18 (ap-south-1, TimeZone=UTC, Multi-AZ, FORCE RLS on 37 tables)"]
  CRON["External Scheduler (1-5 min, CRON_SECRET)"] --> APP
  EXP["Off-Host Audit Exporter (hims_audit_reader, KMS Ed25519)"] --> DB
  EXP --> WORM["S3 Object-Lock Compliance Bucket (ap-south-1, >=180d CERT-In)"]
  APP --> ALERT["OTel / Sentry / CloudWatch (5xx, cron != 200, LOGIN_FAILED, clock skew)"]
  APP --> MSG["TRAI-DLT SMS + Meta WhatsApp Cloud API"]
```

---

## 3. Mandatory Gate 4 (`E-M18`) Technical Specifications

### 3.1 `180`-Day CERT-In WORM Audit Archive
- **Bucket:** Dedicated S3 bucket in **`ap-south-1`**, **Object Lock enabled in `COMPLIANCE` mode**, default retention **`180` days** (minimum; extend to `7–10` years if buyer counsel requires statutory medical-record archival matching), public access **blocked**, SSE-KMS encrypted.
- **Role:** Run `scripts/export-audit-logs.ts` on an isolated scheduled job (e.g., hourly/daily cron) using **`hims_audit_reader`** (`SELECT`-only on `AuditLog` & `AuditExport`, zero write grants).
- **Signing Key Custody:** Store **`Ed25519` private key** in KMS/HSM or dedicated off-host secrets manager (`AUDIT_SIGNING_PRIVATE_KEY_PEM`) — **never** on the PostgreSQL host or Vercel runtime. Rotate annually and keep public keys archived for offline verification (`scripts/verify-audit-export.ts --require-signature`).
- **Retention Proof:** Quarterly automated verification job restores latest archive to a scratch container with zero DB vars and asserts `AUDIT VERIFY OK`.

### 3.2 Alerting & Observability Minimum Set
| Alert | Trigger | Action |
|---|---|---|
| **Uptime / DB** | `/api/health` non-`200` for `>=2` consecutive `60s` checks | Page on-call immediately |
| **HTTP `5xx` spike** | `>1%` of requests over `5m` (or any `42501` privilege error) | Page engineering / DBA |
| **Waitlist / Notification Cron** | `/api/cron/waitlist-expire` returns `207`, `503`, or misses 2 runs | Alert ops (`DEAD_LETTER` / gateway down) |
| **Auth / Brute-force** | Burst of `LOGIN_FAILED` (incl. `NULL`-tenant rows) | Alert security on-call |
| **NTP / Clock Skew** | App-vs-DB UTC drift `>2s` | Alert SRE (affects `AuditLog` timestamps & OTP expiry) |
| **Backup / Snapshot Failure** | Missed daily snapshot or failed restore drill | High-priority ticket (`24h` SLA) |

### 3.3 Required Environment Variables (Zero Shared Values Across Envs)
- `DATABASE_URL` (`hims_app`, pooled, `sslmode=require`) · `MIGRATION_DATABASE_URL` (**CI/cutover runner only — NEVER in app runtime!**) · `AUDIT_EXPORT_DATABASE_URL` (`hims_audit_reader`, exporter only)
- Independent 32+ byte CSPRNG: `AUTH_SECRET`, `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`, `CRON_SECRET`
- Origin / Proxy: `APP_ORIGIN`, `COOKIE_SECURE=true`, `REQUIRE_ORIGIN_HEADER=true`, `TRUST_PROXY_PLATFORM` / `TRUSTED_IP_HEADER` (set **strictly** to match buyer's actual ingress proxy)
- Live Messaging: `OTP_PROVIDER=TRAI_DLT`, `SMS_DLT_*`, `WHATSAPP_*` (leave `NEXT_PUBLIC_ENABLE_DEMO_LOGIN` unset / `false`)

---

## 4. Day-1 Hospital Go-Live Cutover Sequence (Standard PG `18`)

1. Provision India-region PG `18` (`TimeZone=UTC`), create roles (`neondb_owner`/`hims_app`/`hims_audit_reader`), restrict network/IP allowlist, enable automated snapshots + PITR.
2. Run **fresh snapshot-based restore drill** on a scratch clone (closing the currently unvalidated snapshot-restore portion of Gate 3!) and measure RTO/RPO.
3. Run schema migration via owner identity (**never** from app runtime):
   - `npx prisma migrate deploy` (fresh: all `27` migrations; upgrading from `16`: exact `11` delta `#17–#27`)
   - `npx prisma migrate status` (`Database schema is up to date!`)
   - `npx tsx scripts/apply-privilege-separation.ts` (**without** `--create-local-roles` — mandatory!)
4. Verify all `5` checks: `prisma migrate diff --exit-code`, `verify:pg-objects`, `verify:privileges`, `verify:invariants`, `audit:verify:exports` + streaming `hims_audit_reader` `Ed25519` export & zero-DB offline verify.
5. Confirm **zero** `@hims.demo` accounts or synthetic seed rows exist; onboard real initial `ADMIN` via audited bootstrap; run synthetic smoke checks; hand over to controlled pilot.

---

## 5. Indicative Planning Budget Bands *(Quotes Only — Verify Live Vendor Pricing at Sale!)*

> **Disclaimer:** Illustrative planning ranges (INR/month, excl. GST) to scope buyer conversations — **not** binding quotes. Actual pricing varies by USD/INR rate, compute sizing, SMS volume, and vendor discounts.

| Tier | Typical Buyer | Suggested Stack | Rough Infra Range | One-Time External Costs |
|---|---|---|---|---|
| **Demo / Evaluation** *(Current)* | Showcase & clinician walkthrough (`0` real PHI) | Neon Free + Vercel Hobby | **₹0 / mo** | ₹0 |
| **Starter Clinic Pilot** (`1` site, `<200` OPD/day) | Single clinic / small nursing home | Managed PG18 single-AZ (`ap-south-1`) + single container / Vercel Pro + S3 Object-Lock + DLT SMS | **~₹6k – ₹18k / mo** *(cloud + light SMS)* | DLT registration (~₹5k–₹10k/yr), external VAPT (scoped separately), legal DPDP review |
| **Mid-Size Hospital** (`1–3` facilities, `500–2,000` OPD/day) | Multi-dept hospital | RDS/Aurora Multi-AZ (`ap-south-1`) + autoscaled app + WAF/Turnstile + S3 Object-Lock + KMS + Sentry/OTel + SMS/WA | **~₹35k – ₹1.2L / mo** | CERT-In VAPT + annual retest, clinician validation workshops, DPDP legal sign-off |
| **On-Premises Hospital** | Sovereign / existing data center | Buyer-owned dual servers (PG18 primary+replica, Docker/K8s, UPS, off-site `pgBackRest`) | **CapEx + hospital IT ops** *(low SaaS fee)* | Hardware + AMC, site VAPT, DLT/WA if remote booking used |

*Recommended billing model:* **Buyer pays cloud, DLT/SMS/WhatsApp, and VAPT directly under their own accounts** (cleanest DPDP Data-Fiduciary ownership & zero subsidy risk for you), plus your implementation / AMC / licensing fee.
