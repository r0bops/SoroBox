#!/usr/bin/env bash
# Build the Protocol 25 fixture and create the deliberately incompatible
# Protocol 28 metadata probe. Both artifacts stay outside Git history.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ART="$ROOT/artifacts/checkpoint1"
mkdir -p "$ART"

rustup target list --installed | grep -qx wasm32v1-none || rustup target add wasm32v1-none
(
  cd "$ROOT"
  cargo build --locked --release --target wasm32v1-none --manifest-path contracts/Cargo.toml
)

cp "$ROOT/contracts/target/wasm32v1-none/release/sorobox_statebox.wasm" "$ART/sorobox_statebox.wasm"
node "$ROOT/ops/make-incompatible.mjs" "$ART/sorobox_statebox.wasm" "$ART/sorobox_statebox_protocol28.wasm"

echo "fixture: $(sha256sum "$ART/sorobox_statebox.wasm" | awk '{print $1}')  $ART/sorobox_statebox.wasm"
echo "incompatible: $(sha256sum "$ART/sorobox_statebox_protocol28.wasm" | awk '{print $1}')  $ART/sorobox_statebox_protocol28.wasm"
stellar contract info env-meta --wasm "$ART/sorobox_statebox.wasm" --output json
stellar contract info env-meta --wasm "$ART/sorobox_statebox_protocol28.wasm" --output json
