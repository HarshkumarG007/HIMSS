# Gate 4 (`E-M18`) — Neon Protection, Snapshot & SIEM Live Baseline Audit

> **Redaction Notice:** Zero credentials, connection URIs, secret values, or real patient PHI are stored in this artifact.

## 1. Required Artifact Metadata

| Field | Value |
|---|---|
| **Gate / Requirement ID** | `Gate 4 / E-M18 (Neon Production Protection, Snapshots & 180-Day SIEM)` |
| **Named Owner** | HarshkumarG007 (read-only audit captured by AI engineering assistant) |
| **Completion Date (IST)** | `2026-12-23` (`14:37 IST` / `09:07Z`) |
| **Neon Project** | `raspy-fire-63347580` (`HIMS`, PostgreSQL `18`, `aws-us-east-1`) |
| **Independent Reviewer** | `_Pending_` |
| **Verdict** | **`FAIL` / `DEFERRED UNTIL HOSPITAL SALE` (₹0 Free-Tier Policy)** |

---

## 2. Live-Verified Baseline (`describe_project`, `list_branches`, `list_snapshots`, `get_snapshot_schedule`, `list_regions`)

| Control | Current Live Value | Required for Real Hospital Pilot (`PASS`) | Status |
|---|---|---|---|
| **Subscription tier** | `free_v3` (`branches_limit: 10`, **`1/1` snapshot cap**) | Tier supporting multiple manual + automated snapshots, longer PITR, IP allowlist/private networking | **`FAIL` (Free tier — buy at sale)** |
| **PITR history window** | `history_retention_seconds: 21600` (**`6` hours**) | Hospital-approved retention window (typically `7–30` days + scheduled backups) | **`FAIL`** |
| **Production branch protection** | `br-snowy-mountain-avv99u0g` → **`protected: false`** — live test `update_branch(protected: true)` rejected **`[HTTP 422] Protected branches aren't available on your current plan.`** (`req: 4fdf597a-71a3-41e2-8bf4-b2338c399e0e`) | `protected: true` (blocks accidental delete/reset) | **`FAIL` (plan-gated — buy at sale)** |
| **Automated snapshot schedule** | **`schedule: []`** (none) | Non-empty daily/hourly schedule + verified retention | **`FAIL`** |
| **Snapshot inventory** | `1/1`: `snap-fancy-fire-avkssov1` (`2026-12-18T09:38:09Z`, ~5 days stale); `create_snapshot` returned `HTTP 422 snapshots limit exceeded` | Fresh scheduled + pre-migration snapshots + verified **snapshot-based restore drill** | **`FAIL`** |
| **IP allowlist / network restriction** | `allowed_ips.ips: []`, `block_public_connections: false` | Restricted ingress or documented serverless/private-network control | **`FAIL`** |
| **Primary DB region (cross-ref Gate 5)** | **`aws-us-east-1`** *(Vercel runtime `iad1`)* | India residency (`ap-south-1` / Mumbai) before real Indian PHI — **`Neon/list_regions` confirms Neon offers NO India region** (closest is `aws-ap-southeast-1` Singapore) | **`FAIL` (requires non-Neon PG18 host in India)** |
| **HIPAA flag** | `hipaa: false` | Evaluate BAA/DPDP requirements per buyer contract | Info / Gate 5 |
| **External `180`-day CERT-In SIEM / WORM archive** | Not provisioned (manual local `export-audit-logs.ts` drill only) | Automated scheduled `hims_audit_reader` exports to S3 Object-Lock / WORM bucket with `180`-day retention | **`FAIL`** |
| **Off-host Ed25519 signing key custody** | Ephemeral drill key only | KMS/HSM-backed `Ed25519` key custody + rotation SOP | **`FAIL`** |
| **Runtime alerting & clock-skew monitoring** | Not provisioned | Alerts on `5xx`, cron non-`200` (`207`/`503`), `LOGIN_FAILED` (`NULL` tenant), app-vs-DB clock skew, uptime | **`FAIL`** |
| **Vercel plan tier** | **`Hobby`** (non-commercial) | Pro/Enterprise + `bom1` Mumbai function region + DPAs (or self-hosted Node/Docker in India VPC) | **`FAIL` (buy at sale)** |
| **Account IAM / MFA attestation** | Not independently documented | Attested MFA/SSO + least-privilege IAM on Neon, Vercel, GitHub | **`PENDING`** |
| **Vercel `AUTH_SECRET` & DB role rotation** | **Completed & verified `2026-12-23`** (`0` `readable-secret`, `9/9` live roles rotated, local `.env` blanked) | Bypass secret removed & temporary Shareable Link revoked (owner-confirmed `2026-12-23`) | **`PASS`** |

---

## 3. Owner Policy & ₹0 Path (`2026-12-23`)

- **Strict ₹0 Policy:** Stay on free tier for all synthetic demo/evaluation environments until a real hospital signs/purchases a deployment; upgrade & customize strictly to the buyer's budget and compliance requirements.
- **Release Verdict:** Stays honestly **`FAIL` / `HARD HOLD`** (`NO-GO` for real patient PHI) while on free tier — never spend prematurely, never claim free tier is production-certified.
- **Key Architectural Catch (India Residency / Gate 5):** `Neon/list_regions` (`11` regions total) has **no India region** (no `aws-ap-south-1` / `azure-centralindia`; closest is `aws-ap-southeast-1` Singapore). Upgrading Neon later still won't satisfy India-only data residency. When a hospital signs, deploy standard PostgreSQL `18` to an India-region host (e.g., AWS RDS/Aurora `ap-south-1`, GCP Cloud SQL `asia-south1`, Azure PostgreSQL `Central India`, Supabase `ap-south-1`, or hospital on-prem). HIMSS uses standard PG18 + Prisma + RLS/triggers with zero Neon-proprietary lock-in.

## 4. What Can Still Be Done for ₹0 Right Now

1. **Vercel cleanup (open tab):** Click **`Remove`** on Protection Bypass for Automation and **`Revoke`** on the `4m ago` Shareable Link (`himss-portal.vercel.app`).
2. **Optional ₹0 Neon flag test:** Attempt `protected: true` on `production` (`br-snowy-mountain-avv99u0g`) — Free tier may allow or reject it at zero cost.
3. **Zero-cost Buyer-Ready Go-Live Kit:**
   - Gate 4/5 **Deployment & Infrastructure Blueprint** (standard PG18 India-region options, `180`-day WORM/S3 Object-Lock, KMS `Ed25519`, alerting/cron spec, buyer cost-tier matrix).
   - Gate 1 **VAPT Scope Sheet** (synced to `e8c8b37`: `142` HTTP handlers across `102` route files, auth/RLS/HIC/public routes — ready to quote on Day 1).
   - Gate 6 **Clinician Walkthrough Kit (`CH-01`–`CH-07`)** (fillable synthetic script runnable today for ₹0 on the Preview deployment).
   - Gate 2/5 **TRAI-DLT, WhatsApp & DPDP Template Pack** (drafts marked *Legal/Counsel Review Required*).
