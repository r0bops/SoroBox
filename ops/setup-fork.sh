#!/usr/bin/env bash
# Build the pinned Soroban Fork server. The checkout lives in a cache directory
# outside the Git worktree; the tested lockfile is committed under ops/fork/.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT/ops/fork.pin"
CACHE_DIR="${SOROBOX_CACHE_DIR:-$ROOT/.cache}"
SRC="${SOROBOX_FORK_SRC:-$CACHE_DIR/soroban-fork}"
BIN="$SRC/target/debug/soroban-fork"
MARKER="$SRC/.sorobox-rev"
FORCE=0
if [[ "${1:-}" == "--force" ]]; then FORCE=1; fi

LOCK_SHA="$(sha256sum "$ROOT/ops/fork/Cargo.lock" | awk '{print $1}')"
if [[ "$LOCK_SHA" != "$SOROBOX_FORK_LOCK_SHA256" ]]; then
  echo "fork: committed lockfile hash mismatch: expected $SOROBOX_FORK_LOCK_SHA256, got $LOCK_SHA" >&2
  exit 1
fi

if [[ "$FORCE" != "1" && -x "$BIN" && -f "$MARKER" ]]; then
  if [[ "$(cat "$MARKER")" == "$SOROBOX_FORK_REV" ]]; then
    if [[ "$("$BIN" --version 2>/dev/null | head -1)" == *"$SOROBOX_FORK_VERSION"* ]]; then
      echo "fork: reusing $("$BIN" --version) at $BIN"
      echo "fork: revision $SOROBOX_FORK_REV"
      exit 0
    fi
  fi
fi

mkdir -p "$CACHE_DIR"
if [[ ! -d "$SRC/.git" ]]; then
  rm -rf "$SRC"
  git init -q "$SRC"
  git -C "$SRC" remote add origin "$SOROBOX_FORK_URL"
fi

echo "fork: fetching $SOROBOX_FORK_REV"
git -C "$SRC" fetch --depth 1 origin "$SOROBOX_FORK_REV"
git -C "$SRC" checkout -q --force FETCH_HEAD
git -C "$SRC" clean -q -fd -e target -e Cargo.lock

cp "$ROOT/ops/fork/Cargo.lock" "$SRC/Cargo.lock"
ACTUAL_LOCK="$(sha256sum "$SRC/Cargo.lock" | awk '{print $1}')"
if [[ "$ACTUAL_LOCK" != "$SOROBOX_FORK_LOCK_SHA256" ]]; then
  echo "fork: lockfile hash mismatch: expected $SOROBOX_FORK_LOCK_SHA256, got $ACTUAL_LOCK" >&2
  exit 1
fi
echo "fork: lockfile $ACTUAL_LOCK"

echo "fork: building (this is the slow first-run step)"
(
  cd "$SRC"
  CARGO_PROFILE_DEV_DEBUG=0 cargo build --locked --features server
)

"$BIN" --version
echo "$SOROBOX_FORK_REV" > "$MARKER"
sha256sum "$BIN" | tee "$SRC/.sorobox-bin-sha256"
