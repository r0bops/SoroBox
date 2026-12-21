#!/usr/bin/env bash
# Reproducible local setup for the Checkpoint 1 slice.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -d node_modules || "${SOROBOX_FORCE_SETUP:-0}" == "1" ]]; then
  npm ci
fi

npm run build
bash ops/setup-fork.sh
bash ops/setup-playground.sh
bash ops/setup-fixture.sh
npm run fixtures:compatibility

command -v docker >/dev/null || { echo "docker is required" >&2; exit 1; }
docker info >/dev/null || { echo "docker daemon is not reachable" >&2; exit 1; }
for image in postgres:16 node:24-alpine; do
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    echo "setup: pulling $image"
    docker pull "$image"
  fi
  echo "setup: image $image $(docker image inspect "$image" --format '{{.Id}}')"
done

echo "setup: complete"
