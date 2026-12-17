#!/bin/sh
# Vercel Ignored Build Step for himss-portal.
# Exit 0 => skip redundant build (save Function Storage on docs/tests-only pushes).
# Exit 1 => proceed with full Vercel build.

set -eu

if [ -z "${VERCEL_GIT_PREVIOUS_SHA:-}" ] || [ -z "${VERCEL_GIT_COMMIT_SHA:-}" ]; then
  exit 1
fi

# Always proceed on manual/env-change redeploy where previous == current SHA.
if [ "$VERCEL_GIT_PREVIOUS_SHA" = "$VERCEL_GIT_COMMIT_SHA" ]; then
  exit 1
fi

# Explicit opt-in override in commit message.
case "${VERCEL_GIT_COMMIT_MESSAGE:-}" in
  *"[vercel-build]"*)
    exit 1
    ;;
esac

# Shallow clones or force-pushed histories without base commit fall back safely to building.
if ! git cat-file -e "${VERCEL_GIT_PREVIOUS_SHA}^{commit}" 2>/dev/null; then
  exit 1
fi

if git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- \
  src/ \
  prisma/schema.prisma \
  next.config.ts \
  package.json \
  package-lock.json \
  tsconfig.json \
  postcss.config.mjs \
  scripts/vercel-ignore-build.sh
then
  echo "Skipping Vercel build: no application runtime files changed since $VERCEL_GIT_PREVIOUS_SHA"
  exit 0
fi

exit 1
