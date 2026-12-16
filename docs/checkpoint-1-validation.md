# Checkpoint 1 validation log — private state and isolation

**Status: PASS — 2026-12-13.** This log records real runs of the delivered CLI against Docker-isolated Soroban Fork workers. It covers only Builder Slice A / product Checkpoint 1. Reflector and later checkpoints have not been started.

The primary evidence below is run `20261213202415-1bvhou`, executed in the repository working tree and matching the current `artifacts/checkpoint1/report.json`. A source-only copy run (`20261213194024-lyd8li`) passed the same command and proves the clean setup path. Earlier runs (`20261213193732-8qgysx` and `20261210222655-hpl1fw`) are retained in the run history and archive; their generated values are superseded by the current run.

## 1. Run identity

| Field | Value |
| --- | --- |
| Command | `npm run checkpoint1` |
| Primary run ID | `20261213202415-1bvhou` |
| Started / finished | `2026-12-13T20:24:15.370Z` / `2026-12-13T20:24:38.442Z` |
| Code revision | `24c735e985e926e09fe61cbe6422db68b8d7376a` plus the Checkpoint 1 working tree described here |
| Working-tree state | `README.md` modified; `.gitignore`, `contracts/`, `docs/`, `ops/`, `package-lock.json`, `package.json`, `src/`, `tsconfig.json` untracked |
| Implementation source digest | `d4e607279c6a159b3ee6c987414bacf6e242360db2704dfaba177f5398d849b4` over `src/`, `contracts/`, and `ops/` (generated targets excluded); includes the live dashboard CLI added after the 2026-12-13 qualification run |
| Generated evidence | `artifacts/checkpoint1/report.json`, `artifacts/checkpoint1/summary.md` (the older `last-run.log` is from the 2026-12-10 run) |
| Clean-copy evidence | `artifacts/checkpoint1/clean-copy/report.json`, `summary.md`, `run.log` |
| Live-dashboard smoke evidence | `artifacts/checkpoint1/live-smoke/report.json`, `summary.md`, `plain.log`, `tui-final.txt` |
| Fixture contract | `contracts/statebox` (Protocol 25 state fixture) |
| Network | Public testnet identity (`Test SDF Network ; September 2015`) via `https://soroban-testnet.stellar.org` for Fork metadata and read-only absence checks |
| Authorization mode | **trusted** — Fork accepts unsigned local envelopes; this is not verified signing |
| Private worker backend | `soroban-fork 0.9.5`, commit `4c42410df21711fb49d7b936e0017b35b3d933f0` |
| Effective private protocol | **25** from both `getNetwork` and `getVersionInfo` |
| Public protocol observed | 30 at ledger `6233963` |
| Private ledgers | `6233960` (workers A/B), `6233962` (reset worker) |
| Sandbox actor | `sandboxOperator` = `GBVIM3YTL452WZJGNV5NAQ7GITWHAJI3W4OPCNOBXY6H5GSAAQYZVZUE` (ephemeral test identity; signing material discarded) |

The Fork `getVersionInfo` response reports `commitHash: "unknown"` and `buildTimestamp: "unknown"`. The build revision is established by the pinned checkout and the binary/lock hashes below.

## 2. Run history

| Run | Date | Scope | Result |
| --- | --- | --- | --- |
| `20261210222655-hpl1fw` | 2026-12-10 | Earlier Checkpoint 1 qualification; preserved in [the archive](archive/checkpoint-1-validation-2026-12-10.md) | PASS |
| `20261213193732-8qgysx` | 2026-12-13 | Earlier in-repo requalification; preserved in [the archive](archive/checkpoint-1-validation-2026-12-13-1937.md) | PASS |
| `20261213194024-lyd8li` | 2026-12-13 | Source-only copy with no `node_modules`, `dist`, `.cache`, `artifacts`, or `contracts/target`; `npm run checkpoint1` built and passed | PASS |
| `20261213202415-1bvhou` | 2026-12-13 | Primary in-repo run; matches the current `artifacts/checkpoint1/report.json` | PASS |

## 3. Reproducible setup

Prerequisites: Node `24.16.0`, npm `11.13.0`, Rust/Cargo `1.95.0`, Stellar CLI `26.1.0`, Docker `29.8.2`, the `wasm32v1-none` target, and network access to GitHub, crates.io, npm, and public Stellar testnet RPC. The Docker daemon must be reachable.

```sh
npm ci
npm run build
bash ops/setup-fork.sh
bash ops/setup-fixture.sh
npm run checkpoint1
```

The one command used for the recorded run was:

```sh
npm run checkpoint1
```

`ops/checkpoint1.sh` runs `ops/setup.sh` automatically when `node_modules`, `dist`, the Fork binary, or the fixture WASM is missing. `ops/setup.sh` runs `npm ci`, the TypeScript build, `ops/setup-fork.sh`, `ops/setup-fixture.sh`, and image pulls. Useful cleanup command if a process is interrupted:

```sh
npm run cleanup
```

The clean-copy run was executed from `/tmp/opencode/sorobox-clean`, created by copying the source-only tree and running `npm run checkpoint1`. It built Fork and the fixture from the pinned inputs, observed the same artifact hashes, deployed contract `CCV4YUWBQYZWPNRICDEEKEKGOCHYMSZSLXIL7NHUDL7CWMJU25UDEA34`, and passed all checks.

### Pinned dependency evidence

| Item | Observed |
| --- | --- |
| Fork source | `https://github.com/lobotomoe/soroban-fork.git` at `4c42410df21711fb49d7b936e0017b35b3d933f0` |
| Fork version | `soroban-fork 0.9.5` |
| Fork lock SHA-256 | `c19389951da353cf485e39ece2ed5bad0264d5ef594a22bc540d62395cfc8eb9` |
| Fork binary SHA-256 | `efa4e2cbc218645722e2ba76fa60df96df088ae987f67610ddbeda7f5277a388` |
| Lock resolution | `soroban-env-host 25.2.2`, `soroban-sdk 25.3.2`, `stellar-xdr 25.0.0` |
| Fixture lock SHA-256 | `6b754f3f3df5b06669642c78cbb6bda1338a3b990d20039a865688c4f05cf5fd` |
| npm lock SHA-256 | `52b22277b42ca0a8c6c51d92ae13ad902cec3ebd045e2ba9c4d76a61687baced` |
| Node / npm | `v24.16.0` / `11.13.0` |
| Rust / Cargo | `1.95.0` / `1.95.0` |
| Stellar CLI | `26.1.0` |
| Stellar SDK | `@stellar/stellar-sdk 17.5.0` |
| Docker | `29.8.2`, build `7fc2dff` |
| Worker image | `postgres:16`, local image ID `sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94` |
| Relay image | `node:24-alpine`, local image ID `sha256:e67514e5d0f6c46656005e1b693b2ec9d52e80b641307de684d4a015ba7a4eaf` |

The worker image tag is a local runtime base, not a registry digest pin. The local image IDs above are the IDs used in this run. A clean machine must resolve the same base image or the run should be re-qualified.

## 4. Artifacts

| Artifact | SHA-256 | Bytes | Declared protocol |
| --- | --- | --- | --- |
| `artifacts/checkpoint1/sorobox_statebox.wasm` | `aa41fcb44d42e440199645c4f593fe60d2874d9e31370dcaef36f44e0c4ec7f2` | 2111 | 25 |
| `artifacts/checkpoint1/sorobox_statebox_protocol28.wasm` | `3a9180bc8ea351bdae44cb23a730cd9bb76777d4d1dec3503219e3c957f55495` | 2111 | 28 |

The Protocol 28 artifact is generated from the same fixture by rewriting the `contractenvmetav0` interface-version entry with `ops/make-incompatible.mjs`. Its module body is unchanged; it exists solely to exercise the declared-protocol compatibility gate. `stellar contract info env-meta` verified both values (`25` and `28`).

## 5. Worker identities

All workers were started with `--accounts 0`, bound Fork RPC to `127.0.0.1:19358` inside their container, had no published host ports, and used a private internal Docker network with a dedicated read relay.

| Runtime | Worker container ID | Relay container ID | Internal network ID | Ledger |
| --- | --- | --- | --- | --- |
| Worker A | `15bf0ee296a941083eda57931d69ede3df05db3ef4806343ebf74340268c6115` | `fedb209c90f90b7a6befe8b76f30e3575cb824f53ef986ba70078d0ae6b9627b` | `14e66f9688ca6bde836ec74005f0a754c09de003d8c5d72d47542d10086c9b6a` | `6233960` |
| Worker B | `02e1b8934394a5fb57a94b6aaa34206869aae2b5c696a9a5c149728de53ab7ba` | `b47a9b02a108430a5e586597253d2c42f0052c5845595b6b7ba413b06bb67a0f` | `53a478b7dfad7d3945abb9d249c9aa8228a4ad2318a4ff1d7918c420ebcc6070` | `6233960` |
| Worker A reset (`a-reset`) | `4cfa0bd98d6e5a452d65e1bdc52ea403d29e135bb503ea13649ba777095c0255` | `5f979feaa7d3fa64911fa79474c56fec93fbaebb98416a17bda1f93063481218` | `b0a1ced61ff1952ab045a37842ef4d9af13bbce9b53ea65b567b63728ae42da9` | `6233962` |

The worker and reset sandbox actor was an app-generated ephemeral `G...` identity. Its signing material was not persisted in the report. The deployment salt was the fixed 32-byte value `0x42...42`.

Deployed fixture address on all three workers: `CCP5UBY7TRJP7XH34TJQ7F4XZE7AWXHJRZOOXISOWMC66XYDCH4PDNPU`.

The actor is generated fresh per run, so its contract address differs from the 2026-12-10 run even though the fixture WASM hash and fixed salt are identical. Within this run, the reset worker reused the same actor and salt and therefore reproduced the same address.

## 6. Expected versus observed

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
| Worker A upload/deploy | fixture hash, contract ID, code and instance entries present | hash `aa41fc…c7f2`, contract `CCP5…DNPU`, both entries found | PASS |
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
| Worker A upload | `6d3c7e12e69703490f4b28729dc3dbbf11b51e047f29d79efc3d6b28681cf2df` | `6233960` | 1 |
| Worker A deploy | `2a03bec515c3f3ec9833076ae5b24ae90f1dabd52fd6506e23ce300bc7bd4b1c` | `6233960` | 1 |
| Worker B upload | `767809e57d331a60c19001928e7b511d43055fcfcd4a5415425f9fbe02669c5a` | `6233960` | 1 |
| Worker B deploy | `89b165414b3306214f389a1831ea27c615d849184832448cdccc985fdc87cf49` | `6233960` | 1 |
| Worker A `set(42)` | `f0a24386359ce56994d723aa4073e4db5dc2f333a29d35e977cee2564f21a799` | `6233960` | 1 |
| Worker A `add(8)` | `7473814b1d28b84f62bb77ccfe3398ee96a5d39af954ad31ccad5019275c1d13` | `6233960` | 1 |
| Reset worker upload | `733275d0da574e9466da90a8b9b44c3b54aba5c75ec000146607455ec9d04f51` | `6233962` | 1 |
| Reset worker deploy | `3ade407144be1a8863f5a5de385f77b6b9e33bb35bba645fed75ed553ab5db02` | `6233962` | 1 |

The simulation of `set(42)` returned a typed response but no receipt hash, which is expected: Fork's `simulateTransaction` does not commit state or create a transaction receipt. The `get` reads used the same simulation path.

## 7. Containment evidence detail

1. Each worker ran in a Docker container as UID/GID `65534:65534`, with a read-only root filesystem, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--pids-limit 64`, `--memory 512m`, and `--cpus 1`.
2. Each worker was attached only to a dedicated `--internal` Docker network. A separate relay container on that network was also attached to the host bridge network, making the relay the worker's only external route.
3. The worker process was started with `--rpc http://<relay-name>:8787`. It had no public RPC URL in its arguments or environment.
4. The relay allowlist is exactly `getNetwork`, `getLatestLedger`, `getLedgers`, and `getLedgerEntries`. It rejects batches, all other methods (including `sendTransaction`), oversized requests/responses, and upstream redirects. The upstream URL is fixed in the relay process; request bodies cannot supply a URL.
5. From inside the running worker, direct TCP connections to `1.1.1.1:443` and the resolved public RPC address `104.18.7.25:443` both failed with `Network is unreachable`.
6. A `sendTransaction` posted through the relay returned `SOROBOX_RELAY_METHOD_DENIED`; the relay audit recorded `forwarded:false`. No public write was submitted.
7. The private deployed contract footprint returned zero `getLedgerEntries` on public testnet, and the private `set` receipt hash returned `NOT_FOUND` on public testnet.
8. The worker container published no host port (`docker port` empty). The host could not fetch `http://127.0.0.1:19358/`.

## 8. Disposition and limits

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

## 9. Live dashboard mode

`npm run checkpoint1:live` runs the same 30 checks and writes the same `report.json` and `summary.md`, but emits structured events to a terminal dashboard instead of only printing final PASS lines. It shows run ID and elapsed time, current phase, worker containers/relays/networks, state reads, relay decisions, private receipt IDs, check results and final teardown summary. `npm run checkpoint1:live -- --plain` emits the same events as a plain stream (this is also selected automatically when stdout is not a TTY), and `NO_COLOR=1` disables ANSI colors.

Implementation: `src/core/checkpoint-events.ts`, `src/core/checkpoint1.ts` event emission, `src/cli/live-dashboard.ts`, and `src/cli/main.ts`. `npm run check`, `npm run build`, and `npm test` passed after adding the mode.

Live-mode smoke evidence:

| Run | Mode | Result | Notes |
| --- | --- | --- | --- |
| `20261215002505-v3xbq2` | Plain live event stream | PASS, 30/30 checks | Disposable source copy. Real workers and real public reads. |
| `20261215002538-novivw` | TTY dashboard | PASS, 30/30 checks | Disposable source copy; final screen showed all worker, state, relay, receipt and check sections. |

Both live-smoke runs used a temporary test-only host-network relay workaround because Docker bridge egress to `https://soroban-testnet.stellar.org` was timing out on this host at the time (host egress via VPN worked). The committed worker topology was not changed: it remains the dual-homed read relay on a dedicated internal worker network described in section 7. On a host with working Docker egress, `npm run checkpoint1:live` uses that committed topology. The 2026-12-13 qualification runs above used the committed topology and passed. If Docker bridge egress is blocked by host VPN policy routing, both `checkpoint1` and `checkpoint1:live` fail at worker startup with `read relay did not become healthy` or an upstream fetch timeout; fix Docker egress/routing before rerunning. The live-smoke report, plain stream and final TUI screen are preserved under `artifacts/checkpoint1/live-smoke/`.
