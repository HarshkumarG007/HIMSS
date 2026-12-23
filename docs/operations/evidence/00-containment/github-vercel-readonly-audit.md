# Phase A Containment Audit — GitHub & Vercel (Read-Only)

- **Gate / Requirement ID:** `Phase A / A-02` & `A-03` (pre-change read-only baseline)
- **Named Owner:** Antigravity (automated read-only check requested by Project Owner)
- **Completion Date (IST):** `2026-12-23`
- **Secret Handling:** Zero secret values accessed, decrypted, copied, logged, or stored. Names, scopes, timestamps, and flags only.
- **Independent Reviewer:** _Pending (Project Owner / DevOps Reviewer)_
- **Verdict:** **`PARTIAL` — `A-02` (`MIGRATION_DATABASE_URL` absent) `PASS`; `A-03` (Vercel Production Branch decoupling + Preview DB isolation) & GitHub `production` protection rules `PENDING`**

---

## 1. GitHub Actions Environment & Secret Audit (`A-02`)

| Surface | URL Checked | Observed State | Verdict |
|---|---|---|---|
| Environments list | `https://github.com/HarshkumarG007/HIMSS/settings/environments` | Single environment: `production` | Info |
| `production` env secrets | `https://github.com/HarshkumarG007/HIMSS/settings/environments/<gh-prod-env-id>/edit` | **"This environment has no secrets."** (`MIGRATION_DATABASE_URL` **absent**) | **`PASS`** |
| `production` env variables | Same URL | **"This environment has no variables."** | **`PASS`** |
| Repository Actions secrets | `https://github.com/HarshkumarG007/HIMSS/settings/secrets/actions` | **"This repository has no secrets."** (`MIGRATION_DATABASE_URL` **absent**) | **`PASS`** |
| `production` protection rules | Same URL | Required reviewers: **Disabled** · Wait timer: **Disabled** · Deployment branches/tags: **No restriction** · Allow admins to bypass: **Checked** | **`PENDING` (harden before ever adding `MIGRATION_DATABASE_URL`)** |

*Note:* Account `HarshkumarG007` is personal (no org-level secret store checked).

---

## 2. Vercel Project Environment Metadata Audit (`prj_yOsMlAObua1gq1rZUIQXHo8qU3sP`, `decrypt: false`)

| Key | Target(s) | Type / Visibility | Updated (UTC epoch ms) | Findings |
|---|---|---|---|---|
| `DATABASE_URL` | `production` | `sensitive` (`secret`) | `1797490091954` (2026-12-17) | Present; `MIGRATION_DATABASE_URL` **absent** from Vercel runtime |
| `DATABASE_URL` | `preview` | `sensitive` (`secret`) | `1797490089661` (2026-12-17) | Updated **~2s before** `production` `DATABASE_URL`, **before** `himss2-dev` was created on 2026-12-18 — **verify Preview DB target does NOT point to Neon `production`!** |
| `AUTH_SECRET` | `production`, `preview`, `development` | `encrypted` | `1797336861743` (2026-12-15) | Flagged **`readable-secret`** by Vercel — rotate & re-save as `sensitive` (separate prod vs preview values) before any real-patient launch |
| `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`, `APP_ORIGIN`, `CRON_SECRET`, `OTP_PROVIDER`, `SMS_DLT_*`, `WHATSAPP_*` | — | **Absent** | — | Expected pre-cutover; required before real-patient pilot |

## 3. Remaining Phase A Write Actions (Awaiting Owner Go-Ahead)

1. Create & push `release/production` at `06c03ca` (`git checkout -b release/production 06c03ca; git push -u origin release/production`).
2. Set Vercel `Project → Settings → Git → Production Branch` to `release/production` (and verify Preview `DATABASE_URL` points to a non-production Neon branch).
3. Enable `main` branch protection (require PR + `verify`, `pg-verify`, `browser-verify`) and harden GitHub `production` environment protection rules (`Required reviewers` + `main`-only) before ever adding `MIGRATION_DATABASE_URL`.
