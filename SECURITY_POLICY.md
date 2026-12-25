# SECURITY POLICY (UNREVIEWED DRAFT)

> **Status:** `UNREVIEWED DRAFT` · Last reviewed: `2026-12-24`

## Implemented & CI-Tested Controls (Not Independent VAPT)
- 8-role RBAC with 190-handler × 8-role automated matrix (`tests/integration/authz-matrix.test.ts`).
- PostgreSQL 18 `ENABLE + FORCE ROW LEVEL SECURITY` (`74` tables) and least-privilege `hims_app` (`NOBYPASSRLS`).
- TOTP MFA v2 AES-256-GCM keyring + HKDF + `MFA_HMAC_KEY`, single-use hashed recovery codes, mandatory grace for `ADMIN` and `PRIVACY_OFFICER`.
- Strict nonce-based CSP (`style-src 'self' 'nonce-...'`, `script-src 'self' 'nonce-...' 'strict-dynamic'`), `X-Prototype-Mode` header, origin checks, cross-tab `X-Expected-Facility-Id` guard.
- Weak hardcoded demo passwords removed from `prisma/seed-data.ts` and `src/app/(auth)/login/page.tsx` (env-driven or random throwaway non-prod credentials).
- `DEMO_BLOCK_EXTERNAL_INTEGRATIONS=true` / `DEMO_MODE=true` boundary flag plus fail-closed adapters when paid credentials are absent.
- `robots.txt` (`Disallow: /`) and `noindex` metadata — **hygiene only, NOT access control**.

## Known Gaps & Missing Assurance
- **No independent signed VAPT report.**
- **No 24×7 SOC, incident-response SLA, or CERT-In 180-day India log archive.**
- **No HSM/KMS key custody or production DR restore SLA.**
- **Unsigned Tauri 2 installers** (no Authenticode / Apple notarization).
- Placeholder security contact: `configure-before-public-launch@example.invalid` (Release Blocker RB-05).
