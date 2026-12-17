# Fixture contracts

The Rust workspace contains three Protocol 25 test contracts built with
`soroban-sdk = 25.3.2`, matching the pinned Soroban Fork revision.

- `statebox` — Checkpoint 1 state fixture with `get() -> u64`, `set(value: u64)` and `add(delta: u64) -> u64`.
- `is_above` — Stage 2 independent typed-discovery fixture with `is_above(value: i64, limit: i64) -> bool`. It is reused for execution evidence when typed calls arrive.
- `playground_edge` — Stage 2 discovery edge-case fixture with a required constructor and a `Bytes` method, used to verify that unsupported constructors and argument types are explained and blocked without running code.

Build and stage all fixtures:

```sh
rustup target add wasm32v1-none
bash ops/setup-fixture.sh
```

To run only the locked Cargo build:

```sh
cargo build --locked --release --target wasm32v1-none --manifest-path contracts/Cargo.toml
```

Generated files (ignored by Git):

```text
artifacts/checkpoint1/sorobox_statebox.wasm
artifacts/checkpoint1/sorobox_statebox_protocol28.wasm
artifacts/playground/is_above.wasm
artifacts/playground/playground_edge.wasm
```

Statebox hashes are recorded in the Checkpoint 1 validation log. `sorobox_statebox_protocol28.wasm` is generated from the Statebox module by rewriting its `contractenvmetav0` interface version with `ops/make-incompatible.mjs`; the other two files are copied from the locked workspace build.
