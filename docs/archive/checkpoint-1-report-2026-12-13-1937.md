# SoroBox Checkpoint 1 report — 2026-12-13 19:37 UTC (historical)

> Historical record of run `20261213193732-8qgysx`. Superseded by [the current checkpoint report](../checkpoint-1-report.md). Retained to preserve the original recorded values.

**Disposition: PASS.** Checkpoint 1 is implemented and was run against real isolated workers on 2026-12-13 (run `20261213193732-8qgysx`). A source-only copy also passed the same one-command run (`20261213194024-lyd8li`). The full evidence is in [the validation log](checkpoint-1-validation.md) and the generated `artifacts/checkpoint1/report.json`.

## Delivered

- Pinned Soroban Fork `0.9.5` checkout at `4c42410df21711fb49d7b936e0017b35b3d933f0`, built with the tested `Cargo.lock` (`c193899…c8eb9`), `soroban-env-host 25.2.2`, `soroban-sdk 25.3.2`, and `stellar-xdr 25.0.0`.
- Docker worker supervisor with one disposable worker per environment, UID `65534`, read-only root, no capabilities, CPU/memory/PID limits, no published worker port, and an app-owned internal network.
- A fixed-destination read relay that permits only `getNetwork`, `getLatestLedger`, `getLedgers`, and `getLedgerEntries`, rejects batches/writes, caps payloads, disables redirects, and writes an audit log.
- A Protocol 25 `statebox` fixture (`contracts/statebox`) and artifact compatibility preflight using `stellar contract info env-meta`.
- A CLI that runs the whole acceptance probe and writes a structured report: `npm run checkpoint1`.
- A terminal live dashboard that streams the same probe as it runs: `npm run checkpoint1:live` (plain stream: `npm run checkpoint1:live -- --plain`).

## One command

```sh
npm run checkpoint1
```

To watch the same run live in the terminal:

```sh
npm run checkpoint1:live
```

The live view shows current phase, worker containers/relays/networks, state reads, relay decisions, private receipt IDs, check results and final teardown evidence. It runs setup when prerequisites are missing. The generated report is at `artifacts/checkpoint1/report.json`; the human-readable summary is at `artifacts/checkpoint1/summary.md`. The source-only copy run confirms that `npm run checkpoint1` works without a pre-existing `node_modules`, `dist`, `.cache`, `artifacts`, or `contracts/target`.

## Observed evidence

- Two workers started with distinct containers, relays, and internal networks, both reporting the public testnet passphrase and **Protocol 25**; Fork `getVersionInfo` reported `0.9.5`.
- The same fixture WASM (`aa41fc…c7f2`) uploaded and deployed on both workers as `CC3V32N5WJOYXCH3UFDSV3KOUEX4WEOMAH6LZDPPS2HQ2VDN4DN6LI2S`.
- Initial state `0`; simulating `set(42)` left the next read at `0`; applying it made the next read `42`; applying `add(8)` returned `50` and the next read was `50`.
- Worker B still read `0` while worker A read `50`.
- Resetting worker A produced a new runtime with the same fixture address, initial state `0`, and no lookup of the old private receipt (`NOT_FOUND`).
- A Protocol 28 artifact (`3a9180…5495`) was rejected before upload with required `28` versus backend `25` and a remediation message. The worker host independently returned `Error(WasmVm, InvalidInput)` with `"contract protocol number is newer than host", 28`.
- The worker could not reach `1.1.1.1:443` or public RPC `104.18.7.25:443` directly. The relay rejected `sendTransaction` with `SOROBOX_RELAY_METHOD_DENIED`, recorded `forwarded:false`, and only forwarded the four allowed read methods.
- The private contract footprint returned zero entries on public testnet, and the private `set` receipt hash returned `NOT_FOUND` there. No public transaction was submitted.
- Worker, relay, and network teardown passed for success, reset, and an induced failed startup; no SoroBox containers or networks remained.

Local private receipt IDs from this run: upload/deploy A `f6fa5c…be4d0` / `cfa144…3f1fb`, upload/deploy B `438f62…4736c` / `6c4369…6be95`, `set(42)` `be846a…587c`, `add(8)` `9e4488…0a46`, reset upload/deploy `938592…a65de` / `e01f4c…4e312`. These are Fork worker references, not public Stellar transaction hashes.

## Trusted authorization

Fork execution is labeled **trusted**. It accepts unsigned local envelopes and uses recording-mode authorization. This run is evidence for private execution and isolation, not for verified signing or signer rejection.

## Limits carried forward

The pinned Fork supports Protocol 25 while public testnet reports Protocol 30; newer artifacts are rejected. Fork still depends on public testnet for lazy reads and has no `getEvents` endpoint or detailed ledger deltas. Browser/UI mutation controls, adversarial resource-limit testing, registry-digest image pinning, and hard-crash reconciliation remain unqualified. These limits are recorded in the validation log.

**Decision requested:** Confirm Checkpoint 1 so the Reflector baseline (Checkpoint 2) can begin. No Reflector or later-checkpoint work has been started.
