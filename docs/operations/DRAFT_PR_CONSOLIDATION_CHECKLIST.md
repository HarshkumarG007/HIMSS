# Draft PR `#4`–`#8` Consolidation & Safe Merge Checklist

> **Production Safety Boundary:** Merging to `main` is **strictly distinct** from deploying to production or migrating Neon `production`. All 5 Draft PRs remain **`DO-NOT-MERGE`** until human reviewers clear the target gate. Overall real-patient production verdict remains **`FAIL` / `HARD RELEASE HOLD`**; clinical hazards **`CH-01`–`CH-17` remain `UNVALIDATED`**.

---

## 1. Exact Branch & Draft PR Lineage (`2026-12-24 IST`)

| Ref / PR | Branch | HEAD | Stacked On | Contents | Current Posture |
|---|---|---|---|---|---|
| **`release/production`** | `release/production` | `06c03ca` | — | Last deployed v0.1.x production baseline (**Vercel Production Branch**) | **FROZEN — Do not change** |
| **`main`** | `main` | `01c6245` | — | Consolidated Phase 17 + `ADR-032` docs baseline (`protect-main` active) | **Untouched** |
| **PR `#4`** | `feature/e3-auth-security-hardening` | `98ec0f0` | `main` (`01c6245`) | Track 3 / 3.6 Auth, TOTP MFA, password reset, migrations `#28`–`#32` | Open Draft (`DO-NOT-MERGE`, CI `7/7` green) |
| **PR `#5`** | `docs/e3-six-gate-evidence` | `9d858fe` | `main` (`01c6245`) | Six-Gate E3 Release Tracker & Gate 6 clinician walkthrough docs | Open Draft (`DO-NOT-MERGE`, CI `7/7` green) |
| **PR `#6`** | `feature/e3-track3-p3-hardening` | `43a0e4e` | PR `#4` (`98ec0f0`) | Track 3 P3 hardening (`F-07`, `F-09`, `F-10`, E2E Step `3C`) | Open Draft (`DO-NOT-MERGE`, CI `7/7` green) |
| **PR `#7`** | `docs/adr-033-offline-multiplatform-rfc` | `1edd541` | `main` (`01c6245`) | `ADR-033` Offline LAN-First & Multi-Platform RFC | Open Draft (`DO-NOT-MERGE`, CI `7/7` green) |
| **PR `#8`** | `feat/hic-phases-18-23-and-offline` | `4ac43ab` *(code)* | PR `#6` (`43a0e4e`) | CI `release` privilege-separation fix, Phases 18–23 HIC + FHIR R4 (`#33`–`#36`), interactive `/hic/*` UI, Track 1 On-Prem LAN/PWA/Tauri 2, real PG18 `MentalHealthNote` RLS suite, E2E Step `3H`, disposable rollback drill | Open Draft (`DO-NOT-MERGE`, CI **`7/7` green** — run `51512007019`) |

*(Supersession note: PR `#8` already contains every commit from PR `#4` and PR `#6`. PR `#5` and PR `#7` are independent docs-only branches.)*

---

## 2. Mandatory Pre-Merge Safety Checks (Every Time Before Lifting `DO-NOT-MERGE`)

- [ ] **GitHub Actions `MIGRATION_DATABASE_URL` absent:** Confirm in *GitHub → Repository → Settings → Environments → `production` → Secrets* that `MIGRATION_DATABASE_URL` is **absent** (so CI `release` job never migrates Neon `production` silently).
- [ ] **Vercel Production Branch decoupled:** Confirm in *Vercel → `himss-portal` → Settings → Git → Production Branch* that it still points to **`release/production`** (`06c03ca`), NOT `main`.
- [ ] **Protected Neon `production` untouched:** Confirm `br-snowy-mountain-avv99u0g` remains at **`16` migrations**, `4` synthetic patients, snapshot `snap-fancy-fire-avkssov1` preserved.
- [ ] **No unrotated/plain secrets committed:** Confirm `MFA_ENCRYPTION_KEY`, `MFA_HMAC_KEY`, `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`, `AUTH_SECRET`, and `DATABASE_URL` exist solely in target host env vars (never in Git).
- [ ] **CI green on final HEAD SHA:** `verify`, `pg-verify` (incl. `verify:pg-objects`, `verify:privileges`, `verify:invariants`, `verify:credentials`, and disposable HIC rollback drill), and `browser-verify` (incl. Step `3H` `/hic/*` & Hindi `12/12`) all `success`.
- [ ] **Independent review & human approval:** Confirm code/security review sign-offs attached to each PR.

---

## 3. Recommended Controlled Merge Sequence (Git Lever Only — Zero Prod Deploy)

1. **Merge docs PRs first (independent, zero runtime risk):**
   - Merge **PR `#5`** (`docs/e3-six-gate-evidence` @ `9d858fe`) via **Create a merge commit** (preserves exact commit SHAs & CI history).
   - Merge **PR `#7`** (`docs/adr-033-offline-multiplatform-rfc` @ `1edd541`) via **Create a merge commit**.
2. **Choose ONE path for stacked engineering PRs (`#4` → `#6` → `#8`):**
   - **Option A (Preserves per-milestone review history):** Merge PR `#4` (`98ec0f0`) → rebase/verify CI on PR `#6` (`43a0e4e`) and merge → rebase/verify CI on PR `#8` and merge.
   - **Option B (Single superset merge):** Review PR `#4` & `#6` as historical checkpoints, merge **PR `#8`** (`--merge-commit`, preserving every commit SHA from `#4`, `#6`, and `#8`), then close PR `#4` and PR `#6` with explicit `"Superseded by PR #8 merge commit <sha>"` comments (do **not** delete branches until tags are verified).
3. **Tag the consolidated milestone on `main` (never overwrite `v0.1.0-rc.1`):**
   - Example annotated tag: `archive/hic-offline-engineering-rc` (explicitly marked `ENGINEERING-COMPLETE / CLINICAL-UNVALIDATED / NO-GO-FOR-PHI`).
4. **Keep `release/production` frozen at `06c03ca`** until a real-world hospital customer funds and clears Gates 1–6 (VAPT, live TRAI-DLT/WhatsApp DLRs, snapshot-based DR restore, paid Neon/India PG18 residency + backups/SIEM, DPDP Act 2023 counsel + desktop code signing/notarization, and practicing clinician sign-off on `CH-01`–`CH-17`).

---

## 4. Explicit Separate Production Cutover Gates (Later — When Hospital Purchases)

Do **not** move Vercel Production Branch off `release/production` or apply migrations `#17`–`#36` to production until:

1. Target database is provisioned in an **India region** (`ap-south-1` / `asia-south1` / `Central India` / on-prem LAN PG 18 — Neon has zero India regions as of `2026-12-23`).
2. Full pre-cutover snapshot + **snapshot restoration drill** succeed with measured RTO/RPO.
3. Forward migrations `#17`–`#36` AND `npx tsx scripts/apply-privilege-separation.ts` (without `--create-local-roles`) are rehearsed on a clone of the production baseline.
4. `verify:pg-objects`, `verify:privileges`, `verify:invariants`, `verify:credentials`, and offline Ed25519 `audit:verify` all pass.
5. `MFA_ENCRYPTION_KEY`, `MFA_HMAC_KEY`, `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`, `AUTH_SECRET`, and `CRON_SECRET` are configured as separate independent `>=32`-byte secrets.
6. Practicing clinician signs off **`CH-01`–`CH-07`** (and **`CH-08`–`CH-17`** before enabling HIC modules for real patients).
