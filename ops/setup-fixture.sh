#!/usr/bin/env bash
# Build the Protocol 25 fixture and create the deliberately incompatible
# Protocol 28 and 31 metadata probes for the two worker profiles.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ART="$ROOT/artifacts/checkpoint1"
FIXTURES="$ROOT/artifacts/playground"
mkdir -p "$ART" "$FIXTURES"

rustup target list --installed | grep -qx wasm32v1-none || rustup target add wasm32v1-none
(
  cd "$ROOT"
  cargo build --locked --release --target wasm32v1-none --manifest-path contracts/Cargo.toml
)

cp "$ROOT/contracts/target/wasm32v1-none/release/sorobox_statebox.wasm" "$ART/sorobox_statebox.wasm"
node "$ROOT/ops/make-incompatible.mjs" "$ART/sorobox_statebox.wasm" "$ART/sorobox_statebox_protocol28.wasm"
node "$ROOT/ops/make-incompatible.mjs" "$ART/sorobox_statebox.wasm" "$ART/sorobox_statebox_protocol31.wasm" 31
cp "$ROOT/contracts/target/wasm32v1-none/release/sorobox_is_above.wasm" "$FIXTURES/is_above.wasm"
cp "$ROOT/contracts/target/wasm32v1-none/release/sorobox_playground_edge.wasm" "$FIXTURES/playground_edge.wasm"
cp "$ROOT/contracts/target/wasm32v1-none/release/sorobox_balances.wasm" "$FIXTURES/balances.wasm"

echo "fixture: $(sha256sum "$ART/sorobox_statebox.wasm" | awk '{print $1}')  $ART/sorobox_statebox.wasm"
echo "incompatible: $(sha256sum "$ART/sorobox_statebox_protocol28.wasm" | awk '{print $1}')  $ART/sorobox_statebox_protocol28.wasm"
echo "playground incompatible: $(sha256sum "$ART/sorobox_statebox_protocol31.wasm" | awk '{print $1}')  $ART/sorobox_statebox_protocol31.wasm"
echo "is_above: $(sha256sum "$FIXTURES/is_above.wasm" | awk '{print $1}')  $FIXTURES/is_above.wasm"
echo "playground_edge: $(sha256sum "$FIXTURES/playground_edge.wasm" | awk '{print $1}')  $FIXTURES/playground_edge.wasm"
stellar contract info env-meta --wasm "$ART/sorobox_statebox.wasm" --output json
stellar contract info env-meta --wasm "$ART/sorobox_statebox_protocol28.wasm" --output json
stellar contract info env-meta --wasm "$FIXTURES/is_above.wasm" --output json
stellar contract info env-meta --wasm "$FIXTURES/playground_edge.wasm" --output json
