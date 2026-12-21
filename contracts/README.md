# Fixture contracts

The Rust workspace contains four Protocol 25 test contracts built with
`soroban-sdk = 25.3.2`, matching the pinned Soroban Fork revision.

- `statebox` — Checkpoint 1 state fixture with `get() -> u64`, `set(value: u64)` and `add(delta: u64) -> u64`.
- `is_above` — Stage 2 independent typed-discovery fixture with `is_above(value: i64, limit: i64) -> bool`. It exercises signed arguments and boolean results on Fork.
- `playground_edge` — Stage 2 fixture with a supported `u64` constructor and a `Bytes` echo method supported by Stage 3.
- `balances` — Stage 2 private transfer fixture. Use `initialize(owner, amount)` once, then `transfer(from, to, amount)` and `balance(account)`. Its test units are separate from the actors’ native XLM.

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
artifacts/playground/balances.wasm
```

Statebox hashes are recorded in the Checkpoint 1 validation log. `sorobox_statebox_protocol28.wasm` is generated from the Statebox module by rewriting its `contractenvmetav0` interface version with `ops/make-incompatible.mjs`. The remaining fixtures are copied from the locked workspace build.

## Lifetimes

Build the worker boundary fixture with `cargo build --locked --manifest-path contracts/Cargo.toml -p sorobox-lifetimes --target wasm32v1-none --release`. Copy `contracts/target/wasm32v1-none/release/sorobox_lifetimes.wasm` to `contracts/wasm/`. The private probe in `ops/environment-smoke.mjs` uses both storage classes, a TTL-only host extension, and manual code and instance restoration.
