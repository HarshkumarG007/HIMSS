# Phase A Containment Evidence — `A-03` Vercel Production Branch Decoupling

- **Gate / Requirement ID:** `Phase A / A-03`
- **Named Owner:** Antigravity (executed sequentially per Project Owner instruction)
- **Completion Date (IST):** `2026-12-23`
- **Independent Reviewer:** _Pending (Project Owner / DevOps Reviewer)_
- **Verdict:** **`PASS` (Branch Decoupling Complete)** — *Preview DB identity verification, `AUTH_SECRET` rotation/sensitivity hardening, and GitHub protection rules remain **`PENDING`**.*

---

## 1. Step A — Git Branch Creation & Ref Verification
- Created & pushed `release/production` at exact `06c03ca493d22434f18bfb37e8e3e1cd981dc8df` (zero code changes, zero migrations).
- Verified refs:
  - `main`: `06c03ca493d22434f18bfb37e8e3e1cd981dc8df` (local & `origin`, untouched)
  - `release/production`: `06c03ca493d22434f18bfb37e8e3e1cd981dc8df` (local & `origin`)
  - `feat/himss-2-clinical-foundation` (local HEAD): `fde536a44dcb7c52fca51d1375baabf36285e7f4` (frozen, Draft PR `#1`)
  - `docs/adr-032-hic-proposal`: `dd32da9f6835085ec6f0fdbc23369a74f3c53c1f` (stacked Draft PR `#2`)
  - `v0.1.0-rc.1`: `083dea53c2a34ffe77f02d7658501798ff76b96e` (immutable tag)
- GitHub Actions run on `release/production` ([`51247706246`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51247706246)):
  - `pg-verify`: **`success`**
  - `browser-verify`: **`success`**
  - `release`: **`skipped`** *(confirms `release/**` pushes never execute production migrations)*
  - `verify`: **`failure`** solely on `Dependency vulnerability gate` (expected — `06c03ca` predates `mysql2@3.27.0` override in `f3acebc`, matching nightly `main` run `51016129737`).

## 2. Step B — Vercel Production Branch Repointing (Zero Redeploy)
- URL: `https://vercel.com/harsh-kumar-g/himss-portal/settings/environments/production`
- Changed **only** Production Branch: `main` → **`release/production`**
- Confirmed visually after full page reload: `Every commit pushed to the release/production branch will create a Production Deployment.`
- Toast shown: `"success: Branch tracking saved; redeploy a deployment from “release/production” to this environment"` — **`Redeploy` NOT clicked**.
- Verified via `list_deployments`: **zero** new Production deployment triggered (latest `production` record remains `06c03ca`, `CANCELED` docs-only; latest `READY` previews remain `dd32da9` and `fde536a`).
- Evidence artifacts: browser recording `C:\Users\Lenovo\.gemini\antigravity\brain\522ca976-463a-45bb-a0e3-2128c9a70246\recording_6.mp4` and screenshot reported at `steps\277\media_0.png` (zero secret values shown).

## 3. Residual Phase A Hardening Items (Still Open)
- [ ] **Preview DB isolation (`VERIFY`):** Independently confirm which Neon branch `preview` `DATABASE_URL` points to (without printing credentials) before running any Preview write tests.
- [ ] **`AUTH_SECRET` hardening (`PENDING`):** Rotate & re-save as `Secret` (separate `production` vs `preview` values); currently stored as `Config` / `encrypted` across all environments with Vercel warning `"AUTH_SECRET looks like a secret; consider rotating and saving as Secret"`.
- [ ] **GitHub protection rules (`PENDING`):** Enable `main` branch protection (PR + required reviews + `verify`, `pg-verify`, `browser-verify` + no routine admin bypass) and GitHub `production` environment protection (`Required reviewers` + deployment branch restriction) before ever adding `MIGRATION_DATABASE_URL`.
