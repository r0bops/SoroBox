# Checkpoint 1 validation log — 2026-12-10 (historical)

> Historical record of the earlier Checkpoint 1 run. Superseded by [the current validation log](../checkpoint-1-validation.md). Retained to preserve the original evidence.

**Status: PASS — 2026-12-10.** This log records one real run of the delivered CLI against two Docker-isolated Soroban Fork workers. It covers only Builder Slice A (product Checkpoint 1). Reflector and later checkpoints have not been started.

## 1. Run identity

| Field | Value |
| --- | --- |
| Command | `npm run checkpoint1` |
| Run ID | `20261210222655-hpl1fw` |
| Started / finished | `2026-12-10T22:26:55.023Z` / `2026-12-10T22:27:25.695Z` |
| Code revision | `24c735e` plus the uncommitted Checkpoint 1 working tree described in this delivery |
| Generated evidence | `artifacts/checkpoint1/report.json`, `artifacts/checkpoint1/summary.md`, `artifacts/checkpoint1/last-run.log` |
| Fixture contract | `contracts/statebox` (new Protocol 25 state fixture) |
| Network | Public testnet identity (`Test SDF Network ; September 2015`) for Fork metadata and read-only absence checks |
| Authorization mode | **trusted** — Fork accepts unsigned local envelopes; this is not verified signing |
| Private worker backend | `soroban-fork 0.9.5`, commit `4c42410df21711fb49d7b936e0017b35b3d933f0` |
| Effective private protocol | **25** from both `getNetwork` and `getVersionInfo` |
| Public protocol observed | 30 at ledger `6183597` |
| Private ledger | `6183593` (workers A/B), `6183596` (reset worker) |
| Sandbox actor | `sandboxOperator` = `GAL5KNVPKIWVOLKRMMLF52LUD32HILASPREDYEHCMHMJR4Z7UUUMSBZB` (ephemeral test identity; signing material discarded) |

The Fork `getVersionInfo` response reports `commitHash: "unknown"` and `buildTimestamp: "unknown"`; the build revision is established by the pinned checkout and the binary/lock hashes below.

## 2. Reproducible setup

Prerequisites: Node `24.16.0`, npm `11.13.0`, Rust/Cargo `1.95.0`, Stellar CLI `26.1.0`, Docker `29.8.2`, and the `wasm32v1-none` target. The Docker daemon must be reachable. The setup requires network access to GitHub, crates.io, npm, and public testnet RPC.

```sh
npm ci
npm run build
bash ops/setup-fork.sh
bash ops/setup-fixture.sh
npm run checkpoint1
```

`ops/checkpoint1.sh` runs setup automatically when `node_modules`, `dist`, the Fork binary, or the fixture WASM is missing. The one command used for the recorded run was:

```sh
npm run checkpoint1
```

Useful cleanup command if a process is interrupted:

```sh
npm run cleanup
```

### Pinned dependency evidence

| Item | Observed |
| --- | --- |
| Fork source | `https://github.com/lobotomoe/soroban-fork.git` at `4c42410df21711fb49d7b936e0017b35b3d933f0` |
| Fork version | `soroban-fork 0.9.5` |
| Fork lock SHA-256 | `c19389951da353cf485e39ece2ed5bad0264d5ef594a22bc540d62395cfc8eb9` |
| Fork binary SHA-256 | `efa4e2cbc218645722e2ba76fa60df96df088ae987f67610ddbeda7f5277a388` |
| Lock resolution | `soroban-env-host 25.2.2`, `soroban-sdk 25.3.2`, `stellar-xdr 25.0.0` |
| Fixture lock SHA-256 | `6b754f3f3df5b06669642c78cbb6bda1338a3b990d20039a865688c4f05cf5fd` |
| Node / npm | `v24.16.0` / `11.13.0` |
| Rust / Cargo | `1.95.0` / `1.95.0` |
| Stellar CLI | `26.1.0` |
| Stellar SDK | `@stellar/stellar-sdk 17.5.0` |
| Docker | `29.8.2`, build `7fc2dff` |
| Worker image | `postgres:16`, local image ID `sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94` |
| Relay image | `node:24-alpine`, local image ID `sha256:e67514e5d0f6c46656005e1b693b2ec9d52e80b641307de684d4a015ba7a4eaf` |

The worker image tag is a local runtime base, not a registry digest pin. The local image IDs above are the IDs used in this run. A clean machine must resolve the same base image or the run should be re-qualified.

## 3. Artifacts

| Artifact | SHA-256 | Bytes | Declared protocol |
| --- | --- | --- | --- |
| `artifacts/checkpoint1/sorobox_statebox.wasm` | `aa41fcb44d42e440199645c4f593fe60d2874d9e31370dcaef36f44e0c4ec7f2` | 2111 | 25 |
| `artifacts/checkpoint1/sorobox_statebox_protocol28.wasm` | `3a9180bc8ea351bdae44cb23a730cd9bb76777d4d1dec3503219e3c957f55495` | 2111 | 28 |

The Protocol 28 artifact is generated from the same fixture by rewriting the `contractenvmetav0` interface-version entry with `ops/make-incompatible.mjs`. Its module body is unchanged; it exists solely to exercise the declared-protocol compatibility gate. `stellar contract info env-meta` verified both values (`25` and `28`).

## 4. Worker identities

All workers were started with `--accounts 0`, bound Fork RPC to `127.0.0.1:19358` inside their container, had no published host ports, and used a private internal Docker network with a dedicated read relay.

| Runtime | Worker container ID | Relay container ID | Internal network ID | Ledger |
| --- | --- | --- | --- | --- |
| Worker A | `385e5d5e535b7de1d3ce99a476270147359ecc6d695529c35b248550f657c82b` | `457346ad68e0ce8a862a5d7442a55c9914680a081059ae7403fb7b64b1fb0fe8` | `f612761c462c757e0204a145de4d21a7f6f4de5620ae16a9e258a41123433156` | `6183593` |
| Worker B | `211a6b957ea5a7f2fa8ee30d4be13f288bb05de4b50d1462ad042d7ed4588752` | `49a5b2a05c4169fb2706901bc523d3420796863c3a0c1a9c069ad61e20be75f2` | `721d43f4cd95417d57f5da9b2aaaeb8c1f6a03d20ae89ebbe5bf7dc4ba3794f5` | `6183593` |
| Worker A reset (`a-reset`) | `d3371ebd8117f8b728c27f924b1f744df626af99f56fe4e0c5a16228d8ecc7b4` | `4ee88de0469e5e38ab216505ced1a42a08d5743b6abec7d91d96b9bd82d30894` | `b329de60e65eb8044e41fa749fd59a79d0345bebd4219d75ba43e20fd2c93941` | `6183596` |

The worker and reset sandbox actor was an app-generated ephemeral `G...` identity. Its signing material was not persisted in the report. The deployment salt was the fixed 32-byte value `0x42...42`.

Deployed fixture address on all three workers: `CCOY52T5BLZSAXJ7PMTKQAKUOWMG2HEAS4HI7GTOEHSLVHEJZEHZDQOP`.

## 5. Expected versus observed

| Check | Expected | Observed | Result |
| --- | --- | --- | --- |
| Node pin | `24.16.0` | `24.16.0` | PASS |
| SDK pin | `17.5.0` | `17.5.0` | PASS |
| Fork version | `0.9.5` | `soroban-fork 0.9.5` | PASS |
| Fixture protocol | `25` | `25` | PASS |
| Incompatible fixture protocol | `28` | `28` | PASS |
| Worker A identity | testnet passphrase, protocol `25` | same | PASS |
| Worker B identity | testnet passphrase, protocol `25` | same | PASS |
| Distinct runtime identities | distinct containers, relays, networks | all distinct | PASS |
| Published host ports | worker `""`, relay `""` | both empty | PASS |
| Worker A upload/deploy | fixture hash, contract ID, code and instance entries present | hash `aa41fc…c7f2`, contract `CCOY…DQOP`, both entries found | PASS |
| Worker B upload/deploy | same hash and contract ID, code and instance entries present | same | PASS |
| Worker A initial state | `0` | `0` | PASS |
| Simulate `set(42)` | next read remains `0` | `0` | PASS |
| Apply `set(42)` | next read is `42` | `42` | PASS |
| Apply `add(8)` | return `50`; next read `50` | `50`; `50` | PASS |
| Second worker after A writes | A `50`, B `0` | `50`, `0` | PASS |
| Reset worker A | same contract ID, state `0`, old receipt `NOT_FOUND` | same contract ID, `0`, `NOT_FOUND` | PASS |
| Incompatible artifact | rejected before execution with required/backend protocol and remediation | protocol 28 artifact rejected; required 28, backend 25, message includes remediation | PASS |
| Worker host behavior for incompatible artifact | clear rejection | `HostError: Error(WasmVm, InvalidInput)` with `"contract protocol number is newer than host", 28` | PASS |
| Worker direct internet | unreachable | `Network is unreachable` for `1.1.1.1:443` | PASS |
| Worker direct public RPC | unreachable | `Network is unreachable` for `104.18.7.25:443` | PASS |
| Relay `sendTransaction` | local denial, no forwarding | JSON-RPC `-32601`, `SOROBOX_RELAY_METHOD_DENIED` | PASS |
| Relay batch | local denial | JSON-RPC `-32600`, `SOROBOX_RELAY_BATCH_DENIED` | PASS |
| Relay audit | denied write not forwarded; only read methods forwarded | `sendTransaction` event `decision:"deny"`, `forwarded:false`; allowed methods were the four read methods | PASS |
| Worker host reachability | not reachable; no published ports | host fetch failed; `docker port` empty | PASS |
| Private deployment on public testnet | absent | `getLedgerEntries` returned 0 entries | PASS |
| Private receipt on public testnet | absent | `getTransaction` returned `NOT_FOUND` | PASS |
| Worker A teardown | worker, relay, network removed | all removed; no errors | PASS |
| Worker B teardown | worker, relay, network removed | all removed; no errors | PASS |
| No SoroBox leftovers | no containers or networks for the run | none | PASS |
| Failed startup cleanup | failure reported; no containers or networks | failed startup reported; none left | PASS |

### Local receipt IDs

These are SoroBox private-receipt references returned by the Fork worker. They are not public Stellar transaction hashes.

| Action | Local receipt hash | Ledger | Applied changes |
| --- | --- | --- | --- |
| Worker A upload | `8697e0eeb21128ed7bd19af9ca2cb2aa50e911bc5a0fd880a08fb5b8c9cb59ff` | `6183593` | 1 |
| Worker A deploy | `382153dbd5adc2395cef465a68130c82bf986ba982d177b8087d6a67c4e5c110` | `6183593` | 1 |
| Worker B upload | `37ec4ca84e83c2b1a4be0d65b698360d0385d914cd8229d451f7cc9e77e54ef0` | `6183593` | 1 |
| Worker B deploy | `3ed6eb7c94d1fd8980dfb66ee3610e5bf70d9729f1523df4dc90cd813a57fc19` | `6183593` | 1 |
| Worker A `set(42)` | `1fcfad41fef9413f12f772d6e52227fe45556455879cda6e66f902522d5da3d5` | `6183593` | 1 |
| Worker A `add(8)` | `0e5f7552358c7d7cf84953192585123195413d020cf17ea81504debb21d2ab16` | `6183593` | 1 |
| Reset worker upload | `aef3ee40abefda0a6baa2fe84f70f28042ac1a372a6bec012737e15adb42e1f9` | `6183596` | 1 |
| Reset worker deploy | `6cb1c3531f448e38709fc1ac648e4898a06c64b856a31b129e99c5b2d7c0eaa4` | `6183596` | 1 |

The simulation of `set(42)` returned a typed response but no receipt hash, which is expected: Fork's `simulateTransaction` does not commit state or create a transaction receipt. The `get` reads used the same simulation path.

## 6. Containment evidence detail

1. Each worker ran in a Docker container as UID/GID `65534:65534`, with a read-only root filesystem, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--pids-limit 64`, `--memory 512m`, and `--cpus 1`.
2. Each worker was attached only to a dedicated `--internal` Docker network. A separate relay container on that network was also attached to the host bridge network, making the relay the worker's only external route.
3. The worker process was started with `--rpc http://<relay-name>:8787`. It had no public RPC URL in its arguments or environment.
4. The relay allowlist is exactly `getNetwork`, `getLatestLedger`, `getLedgers`, and `getLedgerEntries`. It rejects batches, all other methods (including `sendTransaction`), oversized requests/responses, and upstream redirects. The upstream URL is fixed in the relay process; request bodies cannot supply a URL.
5. From inside the running worker, direct TCP connections to `1.1.1.1:443` and the resolved public RPC address `104.18.7.25:443` both failed with `Network is unreachable`.
6. A `sendTransaction` posted through the relay returned `SOROBOX_RELAY_METHOD_DENIED`; the relay audit recorded `forwarded:false`. No public write was submitted.
7. The private deployed contract footprint returned zero `getLedgerEntries` on public testnet, and the private `set` receipt hash returned `NOT_FOUND` on public testnet.
8. The worker container published no host port (`docker port` empty). The host could not fetch `http://127.0.0.1:19358/`.

## 7. Disposition and limits

**Disposition: PASS for Checkpoint 1.** The private execution path, simulation/apply distinction, cross-worker isolation, reset, incompatible-artifact rejection, worker/relay containment probes, and teardown-on-success/failure all produced observed results matching expectations.

Limitations and unverified areas:

- **Trusted authorization.** Fork accepted unsigned local envelopes under recording-mode/trust mode. This run proves private execution only; it does not prove signature verification, signer rejection, or Soroban authorization trees. Those remain out of scope until a later checkpoint/backend.
- **Protocol ceiling.** The pinned Fork supports Protocol 25 while public testnet reports Protocol 30. Compatible Protocol 25 artifacts run; newer artifacts are rejected. This is a documented constraint, not a protocol port.
- **Upstream dependency.** Fork fetches uncached ledger entries from public testnet through the relay at startup and during execution. A public RPC outage blocks a fresh worker. The relay retries transient Docker DNS failures; it does not provide offline replay.
- **Receipt scope.** Fork has no `getEvents` endpoint and its receipt metadata omits detailed ledger deltas/fee fields. State assertions therefore use explicit contract reads. Local receipt hashes are private references, not public explorer transactions.
- **Resource limits.** Docker CPU/memory/PID/file/read-only limits were configured for each worker, but this checkpoint did not stress-test them under adversarial WASM. No formal container escape or kernel-level security audit was performed.
- **Browser/UI boundary.** Checkpoint 1 has no browser UI or mutation API. The worker has no published host port and was unreachable from the host loopback in this run; origin/host checks for future browser mutations and app-level authorization remain for the workspace checkpoint.
- **Image pinning.** The worker and relay base images were local IDs recorded above rather than registry digest pulls. A clean machine should pull the same images and re-record their IDs before treating this as a portable release rehearsal.
- **Application restart reconciliation.** Teardown was verified for normal success, reset, incompatible-artifact handling, and an induced startup failure. Reconciliation of abandoned containers after a hard app crash is not implemented; `npm run cleanup` is the explicit recovery path.
