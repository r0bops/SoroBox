# SoroBox Checkpoint 1 report — 2026-12-10 (historical)

> Historical record of the earlier Checkpoint 1 run. Superseded by [the current checkpoint report](../checkpoint-1-report.md). Retained to preserve the original evidence.

**Disposition: PASS.** Checkpoint 1 is implemented and was run against real isolated workers on 2026-12-10 (run `20261210222655-hpl1fw`). The full recorded evidence is in [the historical validation log](checkpoint-1-validation-2026-12-10.md). The current `artifacts/checkpoint1/` files are from the 2026-12-13 requalification; this archive preserves the original recorded values.

## Delivered

- Pinned Soroban Fork `0.9.5` checkout at `4c42410df21711fb49d7b936e0017b35b3d933f0`, built with the tested `Cargo.lock` (`c193899…c8eb9`), `soroban-env-host 25.2.2`, `soroban-sdk 25.3.2`, and `stellar-xdr 25.0.0`.
- Docker worker supervisor with one disposable worker per environment, UID `65534`, read-only root, no capabilities, CPU/memory/PID limits, no published worker port, and an app-owned internal network.
- A fixed-destination read relay that permits only `getNetwork`, `getLatestLedger`, `getLedgers`, and `getLedgerEntries`, rejects batches/writes, caps payloads, disables redirects, and writes an audit log.
- A Protocol 25 `statebox` fixture (`contracts/statebox`) and artifact compatibility preflight using `stellar contract info env-meta`.
- A CLI that runs the whole acceptance probe and writes a structured report: `npm run checkpoint1`.

## One command

```sh
npm run checkpoint1
```

It runs setup when prerequisites are missing. The generated report is at `artifacts/checkpoint1/report.json`; the human-readable summary is at `artifacts/checkpoint1/summary.md`.

## Observed evidence

- Two workers started with distinct containers, relays, and internal networks, both reporting the public testnet passphrase and **Protocol 25**; Fork `getVersionInfo` reported `0.9.5`.
- The same fixture WASM (`aa41fc…c7f2`) uploaded and deployed on both workers as `CCOY52T5BLZSAXJ7PMTKQAKUOWMG2HEAS4HI7GTOEHSLVHEJZEHZDQOP`.
- Initial state `0`; simulating `set(42)` left the next read at `0`; applying it made the next read `42`; applying `add(8)` returned `50` and the next read was `50`.
- Worker B still read `0` while worker A read `50`.
- Resetting worker A produced a new runtime with the same fixture address, initial state `0`, and no lookup of the old private receipt (`NOT_FOUND`).
- A Protocol 28 artifact (`3a9180…5495`) was rejected before upload with required `28` versus backend `25` and a remediation message. The worker host independently returned `Error(WasmVm, InvalidInput)` with `"contract protocol number is newer than host", 28`.
- The worker could not reach `1.1.1.1:443` or public RPC `104.18.7.25:443` directly. The relay rejected `sendTransaction` with `SOROBOX_RELAY_METHOD_DENIED`, recorded `forwarded:false`, and only forwarded the four allowed read methods.
- The private contract footprint returned zero entries on public testnet, and the private `set` receipt hash returned `NOT_FOUND` there. No public transaction was submitted.
- Worker, relay, and network teardown passed for success, reset, and an induced failed startup; no SoroBox containers or networks remained.

## Trusted authorization

Fork execution is labeled **trusted**. It accepts unsigned local envelopes and uses recording-mode authorization. This run is evidence for private execution and isolation, not for verified signing or signer rejection.

## Limits carried forward

The pinned Fork supports Protocol 25 while public testnet reports Protocol 30; newer artifacts are rejected. Fork still depends on public testnet for lazy reads and has no `getEvents` endpoint or detailed ledger deltas. Browser/UI mutation controls, adversarial resource-limit testing, registry-digest image pinning, and hard-crash reconciliation remain unqualified. These limits are recorded in the historical validation log.

**Decision requested:** Confirm Checkpoint 1 so the Reflector baseline (Checkpoint 2) can begin. No Reflector or later-checkpoint work has been started.
