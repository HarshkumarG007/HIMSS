#!/usr/bin/env bash
# Encrypted-ready PostgreSQL 18 On-Premises Backup Script (ADR-033)
# Run daily via cron/systemd timer to an external encrypted disk / WORM share.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/himss}"
RETENTION_DAYS="${RETENTION_DAYS:-35}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/himss_${STAMP}.dump"
SHA_FILE="${OUT_FILE}.sha256"

# Pass connection credentials via PGHOST/PGUSER/PGDATABASE + PGPASSFILE (preferred)
# rather than embedding passwords in command-line URIs visible in /proc/<pid>/cmdline.
: "${PGHOST:?PGHOST must be set}"
: "${PGUSER:?PGUSER must be set}"
: "${PGDATABASE:?PGDATABASE must be set}"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

pg_dump --format=custom --no-owner --no-privileges --file="${OUT_FILE}"
sha256sum "${OUT_FILE}" > "${SHA_FILE}"
chmod 600 "${OUT_FILE}" "${SHA_FILE}"

# Optional GPG symmetric/recipient encryption when BACKUP_GPG_RECIPIENT is configured
if [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then
  gpg --batch --yes --encrypt --recipient "${BACKUP_GPG_RECIPIENT}" --output "${OUT_FILE}.gpg" "${OUT_FILE}"
  sha256sum "${OUT_FILE}.gpg" > "${OUT_FILE}.gpg.sha256"
  chmod 600 "${OUT_FILE}.gpg" "${OUT_FILE}.gpg.sha256"
  shred -u "${OUT_FILE}" "${SHA_FILE}"
fi

# Prune backups older than RETENTION_DAYS (hospital retention policies may require longer!)
find "${BACKUP_DIR}" -type f -mtime "+${RETENTION_DAYS}" -delete
echo "Backup complete: ${STAMP}"
