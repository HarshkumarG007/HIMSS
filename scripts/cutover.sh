#!/usr/bin/env bash
set -euo pipefail

# Codified Production Cutover Ritual — enforces safe release sequence:
# Snapshot confirmation -> Preflight -> Owner Migrate -> Drift Diff -> Objects -> Privileges -> Invariants -> Smoke

if [[ -z "${MIGRATION_DATABASE_URL:-}" ]]; then
  echo "ERROR: MIGRATION_DATABASE_URL (neondb_owner) must be exported before running cutover.sh." >&2
  exit 1
fi

if [[ "${MIGRATION_DATABASE_URL}" == *"-pooler."* ]]; then
  echo "ERROR: MIGRATION_DATABASE_URL must use a direct non-pooler endpoint for DDL/migrations." >&2
  exit 1
fi

LIVE_BASE_URL="${LIVE_BASE_URL:-https://himss-portal.vercel.app}"

echo "============================================================"
echo " HIMSS Portal — Production Migration & Cutover Verification"
echo "============================================================"
echo "Target Migration DB : $(node -e "const u=new URL(process.env.MIGRATION_DATABASE_URL); console.log(u.username + '@' + u.hostname + u.pathname)")"
echo "Live Verification URL: ${LIVE_BASE_URL}"
echo ""
read -r -p "Have you rotated/created a fresh pre-cutover Neon snapshot? Type 'yes' to continue: " SNAP_CONFIRM
if [[ "${SNAP_CONFIRM}" != "yes" ]]; then
  echo "Aborted: take a Neon snapshot first."
  exit 1
fi

echo "[1/7] Running static, unit, and dependency gates..."
npm run audit:deps
npm run typecheck
npm test

echo "[2/7] Applying additive migrations as owner (prisma migrate deploy)..."
DATABASE_URL="${MIGRATION_DATABASE_URL}" npx prisma migrate deploy
DATABASE_URL="${MIGRATION_DATABASE_URL}" npx prisma migrate status

echo "[3/7] Verifying zero schema drift (prisma migrate diff)..."
DATABASE_URL="${MIGRATION_DATABASE_URL}" npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code

echo "[4/7] Verifying PostgreSQL catalog objects & sequence headroom..."
DATABASE_URL="${MIGRATION_DATABASE_URL}" npm run verify:pg-objects

echo "[5/7] Applying & verifying least-privilege grants..."
DATABASE_URL="${MIGRATION_DATABASE_URL}" npm run verify:privileges

echo "[6/7] Verifying live database & billing invariants..."
DATABASE_URL="${MIGRATION_DATABASE_URL}" npm run verify:invariants

echo "[7/7] Probing live deployment health (${LIVE_BASE_URL}/api/health)..."
curl -sf "${LIVE_BASE_URL}/api/health" | grep -q '"status":"ok"'

echo ""
echo "CUTOVER VERIFICATION COMPLETE: Safe to push main / promote Vercel deployment."
