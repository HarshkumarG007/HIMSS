# HIMSS On-Premises Hospital LAN Deployment (ADR-033)

> **Engineering Scaffold — NOT Production-Authorized:** Clinical hazards `CH-01`–`CH-17`
> remain `UNVALIDATED`. Do not process real patient PHI until external VAPT, practicing clinician
> sign-off, legal/DPDP counsel review, UPS/backup restoration drill, and code-signing prerequisites
> are satisfied.

## Architecture (Option A — LAN-First Authoritative PostgreSQL 18)

- Tablets (iPad/Android), Windows, and macOS clients connect over **TLS** (`Caddyfile.lan`) to a
  **single authoritative PostgreSQL 18 server** inside the hospital LAN.
- **Zero offline PHI caching:** `public/sw.js` caches only static shell assets (`/_next/static/*`,
  `/manifest.webmanifest`, `/icon.svg`, `/offline.html`). All `/api/*` and clinical HTML routes
  always bypass Cache API.
- **Database role isolation:** Run `prisma migrate deploy` and `scripts/apply-privilege-separation.ts`
  as `himss_owner`, then start the `app` container strictly as `hims_app` (`NOBYPASSRLS`).

## Mandatory Pre-Launch Controls

1. Generate independent >=32-byte secrets for `AUTH_SECRET`, `MFA_ENCRYPTION_KEY`, `MFA_HMAC_KEY`,
   `PHONE_HASH_SECRET`, `OTP_HASH_SECRET`, and `CRON_SECRET`.
2. Protect the server with a dual-conversion UPS, BitLocker/LUKS full-disk encryption, and
   daily encrypted off-host backups (`backup-onprem.sh`) tested via monthly restore drills.
3. Verify offline update bundles with `verify-offline-update.sh` (Ed25519 signature) on a staging
   node before rolling out to the live LAN server.
4. Maintain paper downtime forms for LAN/power outages (linked in `public/offline.html`).
