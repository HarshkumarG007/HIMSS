# Phase A / Pre-Gate 4 — Non-Destructive Secret Hygiene & Rotation Checklist

> **Zero-Exposure Rule:** **NEVER** paste passwords, connection URIs, `AUTH_SECRET`, HMAC keys, or tokens into chat, Git, or evidence files. Perform **all** Neon password resets directly in the **Neon Console** — do **NOT** use the Neon MCP `reset_postgres_role_password` tool, because it returns the **new** password into tool output / conversation transcripts.

## 1. Artifact Metadata

| Field | Value |
|---|---|
| **Requirement ID** | `Phase A / Secret Hygiene & Rotation (Pre-Gate 4)` |
| **Created (IST)** | `2026-12-23` |
| **Status** | **`ALL 10 STAGES COMPLETE & VERIFIED (PASS) — BYPASS & SHARE LINK REMOVED (OWNER-CONFIRMED)`** |
| **Protected Baselines** | `main` = `06c03ca` · `release/production` = `06c03ca` · PR `#1` & PR `#2` = **Draft** · Neon `production` = **`16` migrations** |
| **Verification Owner** | Read-only metadata & endpoint-correlation checks after operator confirms rotation |

---

## 2. Live Baseline Inventory (Metadata Only — Zero Values Read)

### 2.1 Neon Branches & Roles (`raspy-fire-63347580`)

Redacted transcript scan + `list_postgres_roles` timestamps confirm **inherited/shared passwords** across forked branches and prior tool-context exposure:

| Branch (`id`) | Compute Host Prefix | `neondb_owner` (`updated_at`) | `hims_app` (`updated_at`) | `hims_audit_reader` (`updated_at`) | Exposure / Sharing Finding |
|---|---|---|---|---|---|
| **`production`** (`br-snowy-mountain-avv99u0g`, `16` migs) | `ep-patient-star-av9s1tfa` | `2026-12-15T12:53:59Z` | `2026-12-17T06:27:30Z` | `2026-12-17T06:27:36Z` | All 3 roles appeared in local tool transcript |
| **`himss2-dev`** (`br-lucky-queen-avvzdh6e`, `27` migs) | `ep-aged-grass-aveynaz0` | `2026-12-15T12:53:59Z` | `2026-12-17T06:27:30Z` | `2026-12-17T06:27:36Z` | Exact timestamp match → **same 3 passwords inherited from `production`** + exposed in transcript |
| **`pre-increment2-20261219`** (`br-nameless-term-avvzptk9`) | *(branch compute)* | `2026-12-15T12:53:59Z` | `2026-12-17T06:27:30Z` | `2026-12-17T06:27:36Z` | Exact timestamp match → **same 3 passwords inherited from `production`** |
| **`audit-staging`** (`br-wild-block-av7xfwnw`) | `ep-curly-heart-avdlu9j0` | `2026-12-15T12:53:59Z` | `2026-12-17T05:25:33Z` | `2026-12-17T05:25:39Z` | `neondb_owner` matches `production`; `hims_app` / `hims_audit_reader` created separately; all 3 appeared in transcript |

*(Temporary branches `ep-old-forest-avpgd7x6`, `ep-misty-cloud-avf3fu66`, `ep-divine-bar-avm3w5tu`, `ep-young-mud-avlnc77l` also appeared in historical logs; rotating `production` and the 3 remaining branches neutralizes every live credential.)*

### 2.2 Vercel Environment Variables (`prj_yOsMlAObua1gq1rZUIQXHo8qU3sP`, `decrypt: false`)

| Key | ID | Target(s) | Current `type` | `securityIssues` | `updatedAt` (epoch ms) | Action |
|---|---|---|---|---|---|---|
| `DATABASE_URL` | `<vercel-prod-db-env-id>` | `["production"]` | `sensitive` | `[]` | `1797490091954` | Update with **new** `production` `hims_app` **pooled** URI (`-pooler`) immediately after reset |
| `DATABASE_URL` | `<vercel-preview-db-env-id>` | `["preview"]` | `sensitive` | `[]` | `1798001515484` | Update with **new** `himss2-dev` `hims_app` **pooled** URI (`-pooler`) immediately after reset |
| `AUTH_SECRET` | `<vercel-shared-auth-env-id>` | `["production","preview","development"]` | **`encrypted`** | **`["readable-secret"]`** | `1797336861743` | **Replace** with **separate `sensitive`** entries for `production` vs `preview` (do not share one secret across envs) |
| `PHONE_HASH_SECRET`, `OTP_HASH_SECRET` | *(absent)* | — | — | — | — | **Add** independent 32+ byte `sensitive` secrets for **`preview`** now (and **`production`** before Phase 17 cutover) — see §3 |
| `MIGRATION_DATABASE_URL` | *(absent)* | — | — | — | — | **Keep absent** from Vercel runtime & GitHub `production` |

### 2.3 Local Workspace Files (Gitignore Verified)

- `git ls-files ".env*"` → only `.env.example` is tracked (`.gitignore:33:.env*` ignores `.env` and `.env.local`).
- **Local `.env` (`552` bytes)** currently contains `DATABASE_URL` and `DATABASE_URL_UNPOOLED` pointing to **`production` (`ep-patient-star-av9s1tfa`)** plus `AUTH_SECRET` (`len=51`). Must be scrubbed or repointed away from `production` after rotation.
- **Local `.env.local` (`1291` bytes)** holds `VERCEL_OIDC_TOKEN` only (short-lived CLI token; leave or refresh via `vercel env pull` only if pointing to non-prod).

---

## 3. Session & Cryptographic Blast Radius (Verified in Source)

1. **`AUTH_SECRET` (`src/lib/session-token.ts:117-189`):**
   - Single HS256 signing key (no dual-key grace period).
   - **Impact on `production` (`06c03ca`):** Rotating & redeploying immediately invalidates all active 8-hour `(__Host-)hims_session` cookies. Users simply sign in again. **Zero DB schema or data impact.**
2. **`PHONE_HASH_SECRET` / `OTP_HASH_SECRET` (`src/lib/otp-crypto.ts:8-30`):**
   - In Phase 17 code (`fde536a` on Preview), if dedicated `PHONE_HASH_SECRET` / `OTP_HASH_SECRET` are unset, phone & OTP HMACs **silently fall back to deriving from `AUTH_SECRET`**.
   - **Impact on `preview` (`himss2-dev`):** Rotating `AUTH_SECRET` changes newly computed `phoneHash` / `otpHash` values relative to any prior synthetic `OtpChallenge` / `NotificationConsent` rows. Acceptable on synthetic `himss2-dev`, **provided** dedicated `sensitive` `PHONE_HASH_SECRET` & `OTP_HASH_SECRET` are added now so future `AUTH_SECRET` rotations never break phone/OTP hashes.
3. **Redeploy Behavior (`scripts/vercel-ignore-build.sh:13-15`):**
   - Manual / env-change redeploys where `VERCEL_GIT_PREVIOUS_SHA == VERCEL_GIT_COMMIT_SHA` explicitly **`exit 1` (proceed with build)**, so redeploying **`release/production` (`06c03ca`)** picks up the new `production` env vars cleanly without skipping, without touching `main`, and without running any DB migrations.

---

## 4. Step-by-Step Rotation Checklist (Execute Out-of-Band in Browser / Local Terminal)

> **Downtime Note:** Resetting `hims_app` drops existing DB connections and temporarily returns `500` until Vercel redeploys with the updated `DATABASE_URL` (~1–2 min per environment). Perform **Preview first**, verify, then **Production** in a quiet window.

> **Hard Checkpoint (Owner Requirement):** Do **NOT** rotate `production` Neon roles (Stage 7) until **Preview** (`fde536a`) has been redeployed and verified healthy + isolated to `himss2-dev`. Do **not** redeploy Production during Stages 1–6.

| Stage | Action | Status |
|---|---|---|
| **1** | Generate independent 32+ byte CSPRNG secrets locally (never paste in chat) | **`PASS`** (`4` independent 32-byte base64 values in RAM only, `len=44`) |
| **2** | Rotate `himss2-dev` roles (`neondb_owner`, `hims_audit_reader`, `hims_app`) | **`PASS`** (`05:16:19Z` / `05:16:24Z` / `05:16:27Z`) |
| **3** | Update Vercel `Preview` `DATABASE_URL` (`<vercel-preview-db-env-id>`, `Secret`, `himss2-dev` `hims_app` pooled) | **`PASS`** (`updatedAt: 1798002993149`, `ep-aged-grass-aveynaz0-pooler...`, `sslmode=require`, `sensitive`) |
| **4** | Add dedicated Vercel `Preview` `Secret` vars: `PHONE_HASH_SECRET`, `OTP_HASH_SECRET` | **`PASS`** (`<vercel-preview-phone-hmac-env-id>` / `<vercel-preview-otp-hmac-env-id>`, `sensitive`) |
| **5** | Split Vercel `AUTH_SECRET` (delete shared `encrypted` `<vercel-shared-auth-env-id>` → separate `Secret` rows); **redeploy Preview (`fde536a`) ONLY** | **`PASS`** (`production`: `<vercel-prod-auth-env-id>`, `preview`: `<vercel-preview-auth-env-id>`, `0` `readable-secret`; `dpl_FgmPosBCxUCb8nWBHcWZbeZZuq1g` `READY`) |
| **6** | Rotate remaining non-prod Neon roles (`audit-staging` `3/3`; `pre-increment2-20261219` endpoint check) | **`PASS` w/ note** (`audit-staging`: `05:16:45Z`/`05:16:49Z`/`05:16:52Z`; `pre-increment2-20261219` has **no compute endpoint attached**, unreachable over network) |
| **Gate** | **STOP & VERIFY Preview** (`200 /api/health`, `200 /api/public/slots`, `401 /api/auth/me`, `himss2-dev` `hims_app` correlation, `production` stayed `idle`) | **`PASS`** (`health` `05:20:33.097Z` ↔ `backend_start 05:20:33.077Z`; `slots` `05:20:35 GMT` ↔ `query_start 05:20:35.830Z`; `production` `idle` since `05:03:45Z`) |
| **7** | Rotate `production` Neon roles (`neondb_owner`, `hims_audit_reader`, then `hims_app`) | **`PASS`** (`05:27:27Z` / `05:27:32Z` / `05:27:35Z`) |
| **8** | Update Vercel `Production` `DATABASE_URL` (`<vercel-prod-db-env-id>`, `Secret`, `production` `hims_app` pooled) | **`PASS`** (`updatedAt: 1798003661073`, `ep-patient-star-av9s1tfa-pooler...`, `sslmode=require`, `sensitive`) |
| **9** | Redeploy **`ec251d4` (docs-only diff from `06c03ca`)** as `target: "production"` | **`PASS`** (`dpl_C9SDYTith58WR4Y9h1pRpR3AYWMx` `READY`, `/api/health` `200` `"db":"connected"`, `/api/auth/me` `401`, `16` migrations unchanged) |
| **10** | Scrub local `.env` (blank placeholders, keep gitignored) | **`PASS`** (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `AUTH_SECRET`, `NEON_*` all `len=0`; `NODE_ENV="development"`; `.gitignore:33:.env*`) |

> **Post-Check Cleanup (Completed `2026-12-23`, Owner-Confirmed):** Temporary **Protection Bypass for Automation** secret removed (`Remove`) and temporary **Shareable Link** on `himss-portal.vercel.app` revoked (`Revoke`) in Vercel Deployment Protection settings.

---

### Phase 1 — Generate Independent Secrets Locally (Do NOT Paste in Chat)
Generate **6 distinct** 32-byte CSPRNG values in your own PowerShell terminal (store temporarily in your password manager only):
- `AUTH_SECRET_PROD` (32+ bytes, base64url)
- `AUTH_SECRET_PREVIEW` (32+ bytes, base64url)
- `PHONE_HASH_SECRET_PREVIEW` (32+ bytes, base64url)
- `OTP_HASH_SECRET_PREVIEW` (32+ bytes, base64url)
- *(Optional now, required before Phase 17 cutover)* `PHONE_HASH_SECRET_PROD` & `OTP_HASH_SECRET_PROD`

Example generator (run locally, never share output):
```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
```

### Phase 2 — Rotate Non-Production Branches First (`himss2-dev`, `audit-staging`, `pre-increment2-20261219`)
In **Neon Console → Project `raspy-fire-63347580` → Branches → `<branch>` → Roles → Reset password** (choose **unique** password per branch & role; store in password manager):

- [ ] **2.1 `himss2-dev` (`br-lucky-queen-avvzdh6e`):** Reset `neondb_owner`, `hims_audit_reader`, and `hims_app`.
- [ ] **2.2 Vercel `Preview` `DATABASE_URL` (`<vercel-preview-db-env-id>`):** Update **Preview only** to the new `himss2-dev` `hims_app` **pooled** connection string (`ep-aged-grass-aveynaz0-pooler...`, `sslmode=require&pgbouncer=true`). Confirm type remains **`Secret` (`sensitive`)**.
- [ ] **2.3 Vercel `Preview` HMAC vars:** Add `PHONE_HASH_SECRET` and `OTP_HASH_SECRET` targeted to **`Preview` only** as **`Secret` (`sensitive`)** using `PHONE_HASH_SECRET_PREVIEW` and `OTP_HASH_SECRET_PREVIEW`.
- [ ] **2.4 `audit-staging` (`br-wild-block-av7xfwnw`):** Reset `neondb_owner`, `hims_app`, and `hims_audit_reader` (unique passwords).
- [ ] **2.5 `pre-increment2-20261219` (`br-nameless-term-avvzptk9`):** Reset `neondb_owner`, `hims_app`, and `hims_audit_reader` (or confirm whether this historical branch can be retired separately later — do **not** delete without explicit decision).

### Phase 3 — Rotate `AUTH_SECRET` (Split `encrypted` Shared Row → Separate `sensitive` Rows)
In **Vercel → `himss-portal` → Settings → Environment Variables**:

- [ ] **3.1 Remove shared row:** Delete `AUTH_SECRET` (`<vercel-shared-auth-env-id>`, currently `encrypted` across `production`/`preview`/`development`).
- [ ] **3.2 Add `AUTH_SECRET` (`Production` only):** Set type = **`Secret` (`sensitive`)**, target = **`Production`**, value = `AUTH_SECRET_PROD`.
- [ ] **3.3 Add `AUTH_SECRET` (`Preview` only):** Set type = **`Secret` (`sensitive`)**, target = **`Preview`**, value = `AUTH_SECRET_PREVIEW`.
- [ ] **3.4 Redeploy Preview (`fde536a`)** — verify Preview picks up new `DATABASE_URL`, `AUTH_SECRET`, `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`. *(Do **not** touch `production` DB yet until step 4.)*

### Phase 4 — Rotate `production` Neon Roles & Redeploy `release/production` (`06c03ca`)
> Execute steps 4.1 → 4.3 back-to-back in one quiet 2-minute window to minimize `500`s on `himss-portal.vercel.app`.

- [ ] **4.1 Neon `production` (`br-snowy-mountain-avv99u0g`) → Roles:** Reset `neondb_owner` and `hims_audit_reader` first (zero runtime impact), then reset **`hims_app`** (copies new password directly to password manager / clipboard).
- [ ] **4.2 Vercel `Production` `DATABASE_URL` (`<vercel-prod-db-env-id>`):** Update **Production only** to the new `production` `hims_app` **pooled** connection string (`ep-patient-star-av9s1tfa-pooler...`, `sslmode=require&pgbouncer=true`). Confirm type remains **`Secret` (`sensitive`)**.
- [ ] **4.3 Vercel Redeploy Production (`release/production` @ `06c03ca`):** In Deployments, redeploy the current Production deployment (**verify branch = `release/production`**, commit **`06c03ca`** — **NOT** `main`, **NOT** PR `#1`!). Wait for `READY`.

### Phase 5 — Local `.env` & Residual Secret Hygiene
- [ ] **5.1 Local `.env` cleanup:** Remove `production` (`ep-patient-star-av9s1tfa`) URIs and old `AUTH_SECRET` from local `c:\Users\Lenovo\Downloads\HIMSS\.env`; replace with local Docker (`localhost:55432`) or `himss2-dev` `hims_app` + a local-only dev `AUTH_SECRET`. *(Keep `.env` out of Git.)*
- [ ] **5.2 Optional CI/external check:** Confirm GitHub `production` env & repo Actions secrets are still empty (`MIGRATION_DATABASE_URL` absent). Confirm Neon Console API keys & Vercel tokens have not been shared externally.

### Phase 6 — Rollback Plan (If Production Fails to Boot After Rotation)
- **Invalid `DATABASE_URL` format:** Re-copy the **pooled** `hims_app` URI from Neon Console `production` → update Vercel `Production` `DATABASE_URL` → redeploy `release/production` (`06c03ca`). Do **not** revert to the old exposed password.
- **Invalid `AUTH_SECRET` (<16 chars):** `getJwtSecretKey()` throws in production (`src/lib/session-token.ts:127`). Replace with a 32+ byte CSPRNG value → redeploy `release/production`.
- **Note:** Never fall back to `neondb_owner` in Vercel `DATABASE_URL`.

---

## 5. Post-Rotation Independent Verification Steps (Run Read-Only After Operator Says `done`)

1. **`Neon/list_postgres_roles`** on all `4` branches: confirm all `12` `(branch, role)` `updated_at` timestamps advanced past the §2.1 baseline.
2. **`vercel-plugin_vercel/filter_project_envs` (`decrypt: "false"`):**
   - `AUTH_SECRET`: **`2` separate `sensitive` rows** (`["production"]` and `["preview"]`), **`securityIssues: []`** (zero `readable-secret`!).
   - `DATABASE_URL`: **`2` separate `sensitive` rows** (`["production"]` and `["preview"]`), both `updatedAt` bumped.
   - `PHONE_HASH_SECRET` & `OTP_HASH_SECRET`: `sensitive` rows present on `["preview"]`.
   - `MIGRATION_DATABASE_URL`: **absent**.
3. **Zero-secret Production smoke (`release/production` @ `06c03ca`):**
   - `GET https://himss-portal.vercel.app/api/health` → **`200`**
   - `GET https://himss-portal.vercel.app/api/auth/me` (no cookie / pre-rotation cookie) → **`401`**
   - Neon `production` stays at **`16` migrations**, untouched row counts (`patients=4`, `bills=1`, `audit_logs=34`, `audit_exports=8`).
4. **Zero-secret Preview isolation re-probe (fresh `fde536a` Preview deploy from idle baseline):**
   - `GET /api/health` → **`200`** + `GET /api/public/slots?facilityCode=MAIN` → **`200`** correlating to `himss2-dev` `hims_app` `pg_stat_activity`.
   - `production` & `audit-staging` endpoints remain **`idle`**.
5. **Local `.env` check (keys & host prefix only):** Confirm `ep-patient-star-av9s1tfa` no longer appears in `.env`.
6. **Git / PR invariants unchanged:** `main` = `06c03ca`, `release/production` = `06c03ca`, PR `#1` & PR `#2` = **Draft**.
7. *(Optional manual test by owner)* Sign in once on Preview and Production to confirm new cookies issue cleanly (`__Host-hims_session`, `HttpOnly`, `Secure`, `SameSite=Lax`).
