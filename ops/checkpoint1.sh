#!/usr/bin/env bash
# One command to rerun the real Checkpoint 1 probes.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -d node_modules || ! -f dist/cli/main.js || ! -x .cache/soroban-fork/target/debug/soroban-fork \
      || ! -f artifacts/checkpoint1/sorobox_statebox.wasm ]]; then
  bash ops/setup.sh
fi

COMMAND="${1:-checkpoint1}"
shift || true

npm run build >/dev/null
exec node dist/cli/main.js "$COMMAND" "$@"
