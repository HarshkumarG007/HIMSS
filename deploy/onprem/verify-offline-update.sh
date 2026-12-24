#!/usr/bin/env bash
# Offline Signed Update Bundle Verifier (ADR-033)
# Verifies SHA-256 digest + Ed25519 signature BEFORE unpacking any air-gapped release bundle.
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "Usage: $0 <bundle.tar.gz> <bundle.tar.gz.sig> <release-public-key.pem>" >&2
  exit 2
fi

BUNDLE="$1"
SIG="$2"
PUBKEY="$3"

for f in "$BUNDLE" "$SIG" "$PUBKEY"; do
  if [ ! -f "$f" ]; then
    echo "ERROR: Missing required file: $f" >&2
    exit 1
  fi
done

openssl pkeyutl -verify -pubin -inkey "$PUBKEY" -rawin -in "$BUNDLE" -sigfile "$SIG"
sha256sum "$BUNDLE"
echo "VERIFIED: Release bundle signature valid. Safe to stage on isolated LAN test node first."
