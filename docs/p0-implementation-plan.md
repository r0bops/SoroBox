# SoroBox P0 implementation plan

**Basis.** The December 8, 2026 `sorobox-agent-builder-context.md` is the product and engineering specification. The outer hackathon directory holds event notes and the superseded concept. The product repository is `SoroBox/`. Its public `main` was clean at `24c735e` with a README and Apache-2.0 license. The README describes intended sandbox features. Application code, contracts, tests, dependency manifests, and runtime setup are all greenfield. [SoroBox repository](https://github.com/r0bops/SoroBox)

## Backend decision

Use **Stellar testnet for Trustless Work** and **Soroban Fork v0.9.5 for the private Reflector-seeded fixture**. Fork ran the local contract probe, including a changed-parameter rerun on a second worker. Public testnet and the queried mainnet RPC report Protocol 30. Fork runs Protocol 25, and both tested Reflector WASMs require Protocol 28. Read Reflector through official RPC, then pass the observation into the private environment as data. Public testnet supplies the escrow authorization evidence. [Pinned Fork source](https://github.com/lobotomoe/soroban-fork/tree/4c42410df21711fb49d7b936e0017b35b3d933f0) · [Stellar network status](https://dashboard.stellar.org/en)

Label Fork’s apply path **trusted local execution**. Fork reports the upstream testnet passphrase, so routing must also validate the environment ID, backend and approved destination. Use one fresh worker per private run, a private app-to-worker network, restricted egress to approved upstream read methods, and separate sandbox identities. Run with `--accounts 0` to avoid the deterministic key banner. Before exposing uploads, verify process resource limits, size limits, teardown and browser-to-worker access controls. Start with a single-user, self-hosted app. [Fork CLI](https://github.com/lobotomoe/soroban-fork/blob/4c42410df21711fb49d7b936e0017b35b3d933f0/src/bin/soroban-fork.rs) · [Fork server](https://github.com/lobotomoe/soroban-fork/blob/4c42410df21711fb49d7b936e0017b35b3d933f0/src/server/mod.rs)

Use Quickstart in standalone mode if the pinned Fork path fails isolation or repeatability checks in the app. Qualify the oracle and consumer fixture on two disposable Quickstart instances before switching. A Fork protocol port is outside P0. If both private paths fail, report the private gate as unmet. A controlled public-testnet contract demonstration would require explicit authorization and separate labeling. The official SDK fork-testing issue and related snapshot PR both remain open. [Stellar Quickstart](https://github.com/stellar/quickstart) · [Stellar SDK issue #1448](https://github.com/stellar/rs-soroban-sdk/issues/1448) · [Stellar SDK PR #1657](https://github.com/stellar/rs-soroban-sdk/pull/1657)

## Reuse and original work

| Reuse | SoroBox owns |
| --- | --- |
| Stellar SDK and RPC for XDR, account/contract queries, simulation, signing, submission and final status. Stellar CLI and Rust SDK for WASM builds and specs. | Execution adapters and capability checks, invocation and identity binding, artifact uploads, spec-driven forms and evidence normalization. |
| Fork’s Soroban Host, lazy ledger reads, local apply, receipts and native account setup. Preserve Fork’s MIT/Apache-2.0 notices. Quickstart’s Core, RPC and faucet stack are the fallback. | Worker lifecycle and isolation, reproducible fixture setup and network write routing. |
| Trustless Work’s single-release contracts and testnet API. Reflector’s published feed configuration and SEP-40 read interface. | Two installable packages with typed operations and scenarios, a test oracle that implements the required subset of SEP-40, and a WASM consumer that calls it. |
| SQLite and local files for the single-instance app. | Workspace persistence, artifact references, role labels, variable bindings, ordered execution, expected failures, assertions and run history. |

## P0 sequence

### 1. Finish both backend workflows before building the UI

**Trustless Work on public testnet.** Use the current v1.0 Swagger routes for a one-milestone single-release escrow. Provision a server-side testnet API key and distinct dedicated test identities for the active roles, with XLM for fees/reserves and the required test-USDC trustlines and balances. Pin the observed testnet token/SAC and fresh escrow WASM hash. Verify the deploy, fund, complete, approve and release identities, and resolve the actual receiver and fee destinations. The inspected source gives release a distinct role. The deployed ABI governs the run. [Live Trustless Work OpenAPI](https://dev.api.trustlesswork.com/docs-json) · [API-key setup](https://docs.trustlesswork.com/trustless-work/introduction/developer-resources/request-api-key) · [Testnet tokens](https://docs.trustlesswork.com/trustless-work/introduction/stellar-and-soroban-the-backbone-of-trustless-work/testnet-tokens) · [Inspected escrow source](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/tree/ec4182547a0258d4f81694fa596ab90c11a06bd0)

1. Create a fresh escrow with `POST /deployer/single-release`. Validate the returned unsigned XDR against the network, actor and intended action. Sign with the selected test identity, submit through the documented helper, and confirm via public RPC. Bind the confirmed escrow address to later steps.
2. Fund through `/escrow/single-release/fund-escrow` and assert the escrow token balance. Complete via `change-milestone-status` as provider and approve via `approve-milestone` as approver. Verify milestone state and capture pre-release escrow and recipient balances.
3. Simulate a direct release against the deployed escrow using an incorrect release role and assert the verified contract error and phase. The inspected source maps a wrong role argument to error 4. Use that expectation only after confirming the deployed equivalent. Record an API construction rejection, contract simulation error or finalized on-chain failure at its actual stage. Check that the expected rejection left release state and balances unchanged.
4. Submit an authorized `release-funds`. Assert the final released flag, remaining escrow balance and actual recipient balance delta after contract fees and rounding. Store confirmed hashes and public testnet explorer links. Rerun with a fresh engagement ID and one changed parameter. On ambiguous submission, look up the existing hash before rebuilding.

**Reflector and private consumer.** Use the verified testnet exchanges oracle `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`. Simulate `base()`, `decimals()` and `lastprice(Other(BTC))` read-only. Record asset pair, integer price, decimals, source timestamp, observation time, network, contract, WASM hash and simulation ledger. Reject missing, stale or future-dated live quotes against a documented live-data age limit. A stored genuine observation may seed a replay with its original provenance and capture time. [Reflector testnet configuration](https://orchestrator-testnet.reflector.network/config) · [SEP-40](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0040.md)

1. Upload and deploy pinned Protocol 25 oracle and consumer WASMs to a fresh worker. Seed the local oracle from the Reflector reference. Fork’s CLI uses a buffered ledger clock. For replay, derive the fixture timestamp from the worker clock and recorded observation age. Preserve and display both the original timestamp and any adjusted local value.
2. Run the WASM consumer, which calls the local oracle and checks price and age with integer arithmetic. Assert approval under a fresh baseline. Commit a threshold-crossing price shock and assert rejection. Restore the baseline price with a stale timestamp and assert rejection. Display actual consumer returns and label the synthetic inputs.
3. Recreate the fixture and rerun with a changed saved threshold. Verify the changed return, fresh state and private receipts. Confirm the private deployment is absent from public testnet.

### 2. Put both workflows through one runner and workspace

- Start with one TypeScript application, SQLite and local WASM files. Persist one workspace, account IDs and role labels, typed variables, contract references and uploaded bytes/spec/hash, installed integration versions, saved operations/scenarios and immutable run inputs/results. Keep signers and API keys outside workspace storage, exports, logs and browser bundles.
- Implement the operations the two collections use. Check capabilities server-side before executing, distinguish read/simulate from write, and serialize dependent submissions. Use an allowlisted operation registry and one documented variable/output binding syntax. Keep amounts, prices and timestamps exact.
- Resolve step inputs and actor in order, save named outputs, match expected failures by phase and typed code, and stop on unexpected failure. Show which earlier steps committed. Keep unresolved network submissions visibly pending.
- Install integrations as real operation and scenario records. Use official WASM and deployed-address spec extraction. Support the demonstrated common scalar and address types in generated forms, plus typed SCVal/XDR input for cases outside that subset.
- Show each step’s backend, network, phase, status, output or error, and assertion result. Link finalized public hashes to testnet. Show local receipt fields, observed state reads and simulation resource estimates where present. Preserve safe raw evidence and explicitly mark unavailable fields.

### 3. Deliver and rehearse

| Target | Exit condition |
| --- | --- |
| Dec 8–10 | Pin dependencies. Obtain a Trustless Work key and fund role accounts. Validate create and fund with public receipts. Verify worker routing and isolation. |
| Dec 11–14 | Complete escrow lifecycle, scoped rejection and net payout assertion. Run Reflector baseline, price shock, stale case and edited threshold through the same runner. |
| Dec 15–18 | Add integration installation, workspace persistence, import/upload and forms, ordered step editing and inspector. Save, reload and rerun both templates through normal app entry points. |
| Dec 19–20 | Rehearse from a clean checkout. Test wrong-stage failures, integer precision, output binding, private isolation, rejection of forbidden writes and persistence across restart. Document setup, fixture rebuild, lockfiles, capabilities, attribution and limits. Retain genuine completed runs for the demo and verify Passport profiles and public repo linkage. |

Passport’s API returned **December 20 at 22:59 Caracas time** (December 21 at 02:59 UTC). Two natural collections in one workspace satisfy the product brief. Bonus scoring and whether separate collections qualify remain open. [Passport event API](https://demo.stellarpassport.xyz/api/hackathons/build-your-bridge-hackathon) · [Rise In event listing](https://www.risein.com/programs/build-your-bridge-hackathon)

## Checkpoint 1 implementation validation, December 13, 2026

Builder Slice A was implemented and requalified through the delivered CLI. The full expected-versus-observed record, worker identities, containment detail and local receipt IDs are in the [Checkpoint 1 validation log](checkpoint-1-validation.md); the short [checkpoint report](checkpoint-1-report.md) is the confirmation artifact.

| Item | Observed |
| --- | --- |
| Command | `npm run checkpoint1` |
| Live view | `npm run checkpoint1:live` (terminal dashboard; `-- --plain` for streamed lines). Live smoke runs `20261215002505-v3xbq2` (plain) and `20261215002538-novivw` (TTY) both passed 30/30. |
| Primary run | `20261213202415-1bvhou`, PASS, 2026-12-13T20:24:15Z to 20:24:38Z (matches current `artifacts/checkpoint1/report.json`) |
| Clean-copy run | `20261213194024-lyd8li`, PASS, from a source-only copy with no prior `node_modules`, `dist`, `.cache`, `artifacts` or `contracts/target` |
| Code revision | `24c735e985e926e09fe61cbe6422db68b8d7376a` plus the Checkpoint 1 working tree; implementation source digest `d4e607279c6a159b3ee6c987414bacf6e242360db2704dfaba177f5398d849b4` (includes the live dashboard CLI) |
| Backend | `soroban-fork 0.9.5` at `4c42410df21711fb49d7b936e0017b35b3d933f0`; `soroban-env-host 25.2.2`, `soroban-sdk 25.3.2`, `stellar-xdr 25.0.0` |
| Effective private protocol | Protocol 25 on every worker; public testnet reported Protocol 30 |
| Toolchain | Node `24.16.0`, npm `11.13.0`, Rust/Cargo `1.95.0`, Stellar CLI `26.1.0`, Stellar SDK `17.5.0`, Docker `29.8.2` |
| Fork lock / binary SHA-256 | `c19389951da353cf485e39ece2ed5bad0264d5ef594a22bc540d62395cfc8eb9` / `efa4e2cbc218645722e2ba76fa60df96df088ae987f67610ddbeda7f5277a388` |
| Fixture / incompatible SHA-256 | `aa41fcb44d42e440199645c4f593fe60d2874d9e31370dcaef36f44e0c4ec7f2` (protocol 25) / `3a9180bc8ea351bdae44cb23a730cd9bb76777d4d1dec3503219e3c957f55495` (protocol 28) |
| Deployed fixture | `CCP5UBY7TRJP7XH34TJQ7F4XZE7AWXHJRZOOXISOWMC66XYDCH4PDNPU` on both workers and the reset worker |
| State proof | initial `0`; simulate `set(42)` left next read `0`; apply made next read `42`; `add(8)` returned `50` and next read `50`; worker B still read `0` |
| Reset | new worker, same actor/salt, same contract ID, state `0`, old private receipt `NOT_FOUND` |
| Incompatible artifact | app preflight rejected protocol 28 against backend 25 with remediation; worker host independently returned `HostError: Error(WasmVm, InvalidInput)` with `"contract protocol number is newer than host", 28` |
| Routing containment | worker direct TCP to `1.1.1.1:443` and public RPC `104.18.7.25:443` failed with `Network is unreachable`; relay denied `sendTransaction` with `SOROBOX_RELAY_METHOD_DENIED` and audit `forwarded:false`; no published host ports |
| Public isolation | private contract footprint returned 0 public entries; private `set` receipt returned `NOT_FOUND`; no public transaction submitted |
| Teardown | worker A, worker B and reset worker removed their containers, relays and networks; induced startup failure left no containers or networks; no run leftovers |
| Authorization | **trusted** Fork mode; unsigned local envelopes accepted. Verified signing and signer rejection remain unqualified. |

Recorded limits: Protocol 25 ceiling, public-RPC dependency for lazy reads, no `getEvents`/detailed ledger deltas, no adversarial resource-limit or container-escape audit, no browser/UI boundary yet, local image IDs rather than registry digests, and no hard-crash reconciliation. The next implementation checkpoint remains pending explicit owner confirmation.

## Validation log, December 8, 2026

| Check | Observed evidence |
| --- | --- |
| Fork pin and build | crates.io published v0.9.5. The Git tag and default branch pointed to `4c42410df21711fb49d7b936e0017b35b3d933f0`. With Rust and Cargo 1.95.0, the generated lock resolved `soroban-env-host 25.2.2`, `soroban-sdk 25.3.2` and `stellar-xdr 25.0.0`. The server built and started. **75** upstream library tests passed. |
| Network and protocol | `getNetwork`, `getLatestLedger` and `getVersionInfo` identified public testnet at ledger `6147566` and mainnet at `65894047`. Both reported Protocol 30 and RPC `30.0.1`. The first Fork worker reported the testnet passphrase, ledger `6147587` and Protocol 25. Startup logged the 30 → 25 cap. |
| Import compatibility | Native XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` returned `decimals() = 7` on Fork and public testnet. Its executable is built in. The tested exchanges oracle instance loaded into Fork with WASM hash `25fc306065cbb9b05461db78ec259802cb916053ba5b3ab911b0a72dd1a81439`. Stellar CLI reported Protocol 28 for it and the exchanges Beam deployment. Both failed execution on Fork with `Error(WasmVm, InvalidInput)`. General live WASM compatibility remains unproven. |
| Genuine Reflector read | Official testnet RPC returned BTC/USD `4770010087415660149` at 14 decimals, observation timestamp `1796761500` (20:25:00 UTC), latest simulation ledger `6147617`. This is captured data. The Beam deployment returned decimals and base but rejected the attempted one-argument `lastprice` call. Mainnet independently returned a genuine BTC/USD observation via read-only RPC. |
| Private WASM and state | Fork uploaded and deployed separate Protocol 25 oracle and consumer WASMs through local transactions. The consumer returned `false` before a quote existed, `true` for the genuine baseline, `false` for a committed 30% shock at a 90% threshold, and `false` for a committed stale timestamp. The probe used the original source timestamp and a 7,200-second max age. An earlier 1,800-second trial failed because the CLI adds a 3,600-second buffer to the upstream close time. |
| Isolation and rerun | Two workers used independent state and matching fixture IDs. The second began without a quote. It returned `true` for baseline, `true` for the same shock at a 65% threshold, and `false` for stale data. Public testnet `getLedgerEntries` found no instance for the private oracle. App-level access control and egress restrictions remain to be tested. |
| Authorization and evidence | Fork accepted unsigned local envelopes. Apply uses recording-mode authorization. The SDK parsed a `SUCCESS` receipt and boolean return. The baseline exposed simulation minimum resource fee `4673` and four simulation diagnostics. Source constructs receipt metadata with empty change/event lists. `getEvents` returned JSON-RPC `-32601`. The matching native XLM reads produced different simulation fee estimates (Fork `1828`, testnet `6126`). |
| Trustless Work access | Testnet OpenAPI v1.0 listed the required routes, `/helper/send-transaction`, `/helper/get-escrow-by-contract-ids` and `/helper/get-multiple-escrow-balance`. Unauthenticated deploy with an empty body returned HTTP `401`. The documented test USDC issuer resolves to SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, which returned `decimals() = 7` on testnet at ledger `6147699`. A project key, funded roles, exact deployed ABI/signing, fee assertions and a contract-level rejection remain unverified. The spike submitted no public transactions. |
| Quickstart fallback | Docker Engine 29.8.2 is available. The amd64 Quickstart `testing` manifest resolved to `sha256:49a8c0d124643200c41274872d39514a83c37e785fa6cbca58e721cd5b2a0d14`. The image pull had not completed during the spike, so startup and fixture execution remain unverified. |

The Fork baseline and shock in the last run returned local receipt hashes `60e1d5c30bf1338ac54c5371e86dc5a93c8f69543d8d25f7aadb66c2a91287ae` and `678e493ea6759b67f7582a3ca8d782b3f99b67e416d3b5fc8e784004f5b3241e`. Disposable probe code and artifacts were built outside the repository.

### Reproduction notes

```sh
git clone https://github.com/lobotomoe/soroban-fork.git
cd soroban-fork
git checkout --detach 4c42410df21711fb49d7b936e0017b35b3d933f0
cargo generate-lockfile
CARGO_PROFILE_DEV_DEBUG=0 cargo build --locked --features server
CARGO_PROFILE_DEV_DEBUG=0 cargo test --locked --features server --lib
target/debug/soroban-fork --version
target/debug/soroban-fork serve --rpc https://soroban-testnet.stellar.org \
  --listen 127.0.0.1:19358 --accounts 0 --tracing
```

The upstream checkout had no tracked lockfile. The spike-generated Fork lockfile SHA-256 was `c19389951da353cf485e39ece2ed5bad0264d5ef594a22bc540d62395cfc8eb9`. Preserve the actual tested lockfile with the implementation’s build recipe. The JS probe used Node `24.16.0` and `@stellar/stellar-sdk 17.5.0`. Stellar CLI `26.1.0` read contract metadata. The fixture used `cargo build --locked --release --target wasm32v1-none` with exact SDK `25.3.2`. Its oracle and consumer WASM hashes were `b9bbc22e01ad5c36685cda0c868f37c9886ea189966a6a53582ae3f9c8d11b8b` and `661f89bccda806ad901f6042388af19b6680f10693a68c9c675650cb592ea6d3`.

For RPC checks, POST `getNetwork`, `getLatestLedger` and `getVersionInfo` to `https://soroban-testnet.stellar.org` and `https://mainnet.sorobanrpc.com`. Inspect the Reflector deployment with `stellar contract info env-meta --id <contract> --rpc-url <testnet-url> --network-passphrase 'Test SDF Network ; September 2015'`. The local probe used `fork_setBalance` for an ephemeral actor, then SDK-built upload, create and invoke envelopes with `simulateTransaction`, `sendTransaction` and `getTransaction` against two workers. Public probes used read or simulation only.

### Limits to enforce

- Fork fetches uncached live entries after startup and its CLI requires upstream metadata. Captured inputs and explicit clock context make the fixture repeatable. A fixed ledger or cache file cannot establish historical replay, snapshots or production TTL/archival behavior.
- The Fork source exposes `fork_setStorage`, `fork_setCode`, `fork_setLedgerEntry`, `fork_etch` and `fork_closeLedgers`. P0 only needs `fork_setBalance` for account setup. Use contract calls for oracle writes. Keep arbitrary storage/code overrides, a general worker RPC proxy, and unproven capabilities outside P0.
- Trustless Work access is on the critical path. Prove the supported XDR/signing flow before building the escrow UI. If the hosted path remains blocked, a direct ABI path is viable only after a verified public testnet deployment passes every required lifecycle step. A successful read or HTTP response alone leaves the escrow demonstration incomplete.
