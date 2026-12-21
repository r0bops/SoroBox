#!/usr/bin/env bash
# The Stage 1 isolation probe remains on its Protocol 25 baseline.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source ops/fork.pin
UPSTREAM="${SOROBOX_FORK_SRC:-${SOROBOX_CACHE_DIR:-$ROOT/.cache}/soroban-fork}"
git -C "$UPSTREAM" cat-file -e "$SOROBOX_FORK_REV^{commit}" 2>/dev/null || bash ops/setup-fork.sh
(cd ops/fork30 && sha256sum -c SHA256SUMS)
mkdir -p .cache/fork30
# Extract into a fresh staging directory. Do not patch a developer's checkout.
SRC="$(mktemp -d "$ROOT/.cache/fork30-build.XXXXXXXX")"
trap 'rm -rf "$SRC"' EXIT
git -C "$UPSTREAM" archive "$SOROBOX_FORK_REV" | tar -x -C "$SRC"
# Apply outside git repository discovery: the staging directory lives in the
# ignored .cache directory, and git apply run inside a parent repo would skip
# ignored paths instead of patching the extracted source archive.
GIT_CEILING_DIRECTORIES="$ROOT/.cache" git -C "$SRC" apply "$ROOT/ops/fork30/worker.patch"
cp ops/fork30/Cargo.lock "$SRC/"
CARGO_TARGET_DIR="$ROOT/.cache/fork30/target" CARGO_PROFILE_DEV_DEBUG=0 cargo build --locked --features server --manifest-path "$SRC/Cargo.toml" -j "${SOROBOX_BUILD_JOBS:-3}"
.cache/fork30/target/debug/soroban-fork --version
