# Fixture contracts

`statebox` is the Checkpoint 1 state fixture. It is built for Protocol 25 with
`soroban-sdk = 25.3.2`, matching the pinned Soroban Fork revision.

```sh
rustup target add wasm32v1-none
cargo build --locked --release --target wasm32v1-none --manifest-path contracts/Cargo.toml
```

The generated WASM is copied to `artifacts/checkpoint1/sorobox_statebox.wasm`
by `ops/setup-fixture.sh`. The SHA-256 is recorded in the checkpoint report.
