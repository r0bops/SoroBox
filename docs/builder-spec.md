# SoroBox sandbox builder specification

Build a single-user Stellar development workspace. Its first useful workflow lets a developer deploy compiled Soroban WASM into an isolated environment, execute several stateful steps under controlled conditions, inspect the results, and rerun from a fresh fixture. Build the sandbox and Reflector scenario first. Add Trustless Work as a separate signed public-testnet collection through the same scenario runner.

Use the [product specification and confirmation checkpoints](product-spec.md#6-build-parts-and-confirmation-checkpoints) to determine which part to implement next. The slices below provide the engineering details. Some slices contain multiple checkpoints, each with its own evidence and owner confirmation.

## 1. Start here

1. Work in the Git repository at `SoroBox/`, inside the hackathon workspace. Read any applicable `AGENTS.md` and inspect Git status before editing. The project was greenfield when this specification was written. Preserve existing documentation and unrelated edits.
2. Read `/home/rob/Downloads/sorobox-agent-builder-context.md` in full if available. It is the primary product specification. Read [the spike and broader P0 plan](p0-implementation-plan.md) for observed evidence and [the sandbox roadmap](sandbox-roadmap.md) for the sandbox-first sequence. Use this document for implementation details. Treat an observed backend limitation as a constraint on capability claims.
3. Start with the first slice below. Keep each slice runnable through a normal entry point. Add the public-testnet adapter only after the private runner works. Confirm operating credentials and constraints early so the public flow can be validated as soon as that adapter is ready.
4. Record commands, versions, outputs and remaining blockers in the validation log. Commit real fixture source and lockfiles as part of implementation. Demo evidence must come from actual executions. Preserve upstream notices.

### Work order and exit criteria

| Slice | Deliverable | Exit criterion |
| --- | --- | --- |
| **A. Private execution** | Pinned worker build, supervisor, internal JSON-RPC adapter, WASM spec loader, upload/deploy/simulate/apply, native XLM setup and a CLI smoke command. | Two fresh workers can deploy the same fixture and hold different state. A simulation write has no persistent effect. A committed write is visible to the next call. A build declaring a newer required protocol receives a clear error. Confirm private routing and worker teardown. |
| **B. Reflector** | Live read-only reference capture, committed captured observation, Rust test oracle and consumer, and a fixture runner. | A fresh baseline returns `true`, a 30% shock at the default threshold returns `false`, and a stale quote returns `false`. A rerun with a lower threshold changes the shock result. Evidence includes the actual WASM returns and source provenance. |
| **C. Workspace and shared runner** | SQLite persistence, a versioned ordered scenario format, operation registry, small web UI and run inspector. | A user can install Reflector, upload a compatible contract, edit and save a parameter, restart the app, then rerun through the UI. Prior reports retain their original inputs and outcomes. |
| **D. Trustless Work** | Installable single-release scenario, dedicated test actors, signed target-verified submissions and a scoped negative test. | A fresh public-testnet escrow completes the lifecycle. The runner verifies a contract-level rejection with its actual phase, matches the fee-adjusted payout, and displays confirmed testnet hashes. |
| **E. Rehearsal** | Clean-checkout instructions, capability matrix, repeatable smoke tests and complete demo walkthroughs. | Each implemented collection runs through its ordinary app entry point. The handoff records any limitations and missing external prerequisites with evidence. |

## 2. Technology and code ownership

Use one TypeScript application and one small Rust workspace for fixture contracts. Start with Node `24.16.0`, npm with a committed lockfile, and `@stellar/stellar-sdk` exactly `17.5.0` for the tested execution path. Use Node's `node:sqlite` for local persistence and content-addressed files for WASM. React with Vite is a practical UI default. Serve the compiled UI and API under the same loopback origin. The CLI and server should call the same core modules. Pin new dependencies once the clean-checkout path passes. [Node SQLite API](https://nodejs.org/download/release/v24.16.0/docs/api/sqlite.html)

Use Rust/Cargo `1.95.0`, `wasm32v1-none`, fixture `soroban-sdk` exactly `25.3.2`, and Stellar CLI `26.1.0` for contract metadata. Build Fork v`0.9.5` from `4c42410df21711fb49d7b936e0017b35b3d933f0` with the `server` feature. The tested generated lockfile resolved `soroban-env-host 25.2.2`, `soroban-sdk 25.3.2` and `stellar-xdr 25.0.0`. Preserve the exact lock where available and build with `--locked`. If regenerating the lock is required, record the new resolution and rerun the compatibility and fixture tests before calling it equivalent. [Pinned Fork source](https://github.com/lobotomoe/soroban-fork/tree/4c42410df21711fb49d7b936e0017b35b3d933f0) · [Validation log](p0-implementation-plan.md#validation-log-december-8-2026)

Use a simple layout with `src/core/` for operations, scenarios and result types, `src/backends/` for Fork and testnet transports, `src/integrations/` for Trustless Work and Reflector, `src/store/` for SQLite and artifacts, `src/cli/`, `src/server/`, `web/`, `contracts/`, `fixtures/` and `ops/`. Module boundaries matter more than the exact directory names. Keep backend-specific XDR and RPC differences out of the runner and UI.

Reuse Stellar SDK/CLI for transaction construction, XDR, spec extraction, signing and testnet RPC. Reuse Fork for Host execution, private state and local receipts. SoroBox owns worker lifecycle, fixture setup, typed scenarios, UI, reports, integration packages and routing. Maintain the Fork dependency at a pinned revision. A small isolated patch is justified by a measured blocker and must have a reproducer. Prefer upstream contribution where practical.

## 3. Execution backend and isolation

### 3.1 Capability contract

| Capability | Initial Fork implementation |
| --- | --- |
| WASM execution | Actual local Soroban Host execution. The tested backend reported Protocol 25. Record both upstream and effective host protocol. |
| Upload, deploy, simulate, apply and read | Supported for qualified artifacts and tested host functions. Apply carries state forward locally. |
| Authorization | `trusted`. Fork accepted unsigned local envelopes in the spike. Treat actor labels as test inputs. |
| Controlled balance | `fork_setBalance` for native XLM on a managed sandbox actor. |
| Controlled oracle | An ordinary, typed call to the local fixture oracle. |
| Evidence | Local receipt status, typed return, applicable diagnostics and labeled estimates. Query selected state explicitly before and after when needed. The tested Fork has no `getEvents` endpoint and its receipt metadata omits detailed ledger deltas. |
| Other capabilities | API reports `unsupported` for raw storage/code edits, classic trustline or Soroban-token overrides, generic ledger clock control, checkpoint/revert, historical replay and verified local signatures. |

Report explicit capability flags from the backend adapter and also enforce them at the service boundary. The adapter must include environment ID, backend identity, mode, effective protocol and authorization mode in results. On incompatibility, show artifact required protocol, selected backend protocol and remediation. A compatible metadata version is a prerequisite. Actual upload and invocation determine support.

### 3.2 Worker lifecycle and network routing

- Treat a workspace environment as a saved configuration. Treat a runtime as an ephemeral worker with its own ID, expiry, state and recorded run association. Use one fresh worker per scenario run. Interactive steps may share a worker until reset or expiry. Serialize state-changing calls within each worker.
- Start Fork with `--accounts 0` to suppress its built-in key banner. Generate sandbox identities under app control. For the trusted Fork path retain the public identifier and discard unused signing material. Add native XLM with the scoped adapter method. Keep sandbox actor mappings separate from public signing identities.
- Run the worker unprivileged with CPU, memory, process, request and lifetime limits. Give it private storage, a read-only root filesystem where supported, and no workspace, credential or Docker socket mounts. Tie startup and teardown to an app-owned container label and ID. Fail startup on mismatched network, unsupported host protocol or missing readiness evidence. Tear down on success, failure, cancellation and forced timeout. On app restart, reconcile only SoroBox-owned containers and mark abandoned runs interrupted.
- Recommended developer deployment uses Docker with no published worker port. Bind Fork RPC to loopback inside the container. The trusted host supervisor can send the fixed JSON-RPC payload over stdin to a fixed command in the known container, such as a loopback HTTP client using `docker exec -i`. Pass arguments directly without shell expansion. Use an internal Docker network for worker egress and a small fixed-destination read relay for Fork startup and lazy reads. Keep the relay endpoint private. [Docker internal networks](https://docs.docker.com/reference/cli/docker/network/create/#network-internal-mode---internal) · [Docker resource constraints](https://docs.docker.com/engine/containers/run/#runtime-constraints-on-resources)
- Allow the worker relay to call only `getNetwork`, `getLatestLedger`, `getLedgers` and `getLedgerEntries` on the configured Stellar testnet HTTPS endpoint. Match a single JSON-RPC request object, reject batches and other methods, cap payload and response size, and disable redirects. Never accept an upstream URL from a workspace request. Keep the Reflector public-read client separate with its own explicit `simulateTransaction` permission. The future testnet write client is reachable only from allowlisted testnet handlers.
- Fork reports the public testnet passphrase. A passphrase cannot select the transport. Resolve private destination from the runtime record and public destination from server configuration. A failed private operation must end in the private path. The browser calls only typed app operations. Apply loopback binding, origin/host checks for browser mutations, and strict body validation on the app.
- Verify containment with actual runtime checks. Confirm that the worker cannot reach public RPC directly, that its relay rejects a dummy `sendTransaction` request locally without forwarding it, and that the browser cannot reach worker RPC. Check public instance absence using a public read as additional evidence. Keep arbitrary uploads limited to the local single-user release with verified worker limits.

Start with configurable defaults of 1 MiB for an uploaded artifact, 1 CPU, 512 MiB RAM and 64 PIDs per worker, 20 seconds for an RPC call, 60 seconds for startup, 5 minutes per scenario run, and two concurrent private workers. Measure both fixtures and adjust with recorded evidence if the defaults constrain the demo. Apply response/body caps at the read relay and artifact parser as well as the app.

### 3.3 Fork transaction path

1. Resolve environment, actor, capability and target. Validate artifact metadata or contract spec and encode arguments with the pinned SDK. Use a single `InvokeHostFunction` per envelope. Read the private source sequence for each write while holding the worker's write lock.
2. For deployment, use `Operation.uploadContractWasm`, verify the returned/expected WASM hash, then `Operation.createCustomContract` with the local source address, hash and an app-provided salt. Record upload and create receipts separately. If create fails after upload, show partial progress. Treat constructor support as a separately qualified feature. For the initial demo use fixture contracts without constructors and explicit setup calls.
3. For `simulate`, call `simulateTransaction`, decode the returned SCVal, and stop. For `apply`, preflight the same target and arguments, submit through the qualified private path, then query `getTransaction` and decode the actual return. The spike used unsigned private envelopes and successfully read receipts with SDK v17.5.0. Keep local and testnet preparation paths distinct. [Stellar RPC simulation](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/simulateTransaction)
4. Persist the intended transaction hash and submission attempt before sending wherever SDK hashing is compatible. After submission, persist the returned hash and reconcile ambiguous outcomes by querying the same runtime. Stop dependent steps while outcome is unknown. On a lost private worker mark the run interrupted and offer a new fixture run. Avoid silently resubmitting either private or public writes.
5. When decoding, retain the original stable error code where available. Preserve bounded diagnostics and optional resource estimates. Derive state assertions from explicit reads. Missing events, state deltas and fees should appear as unavailable.

Quickstart is a standalone fallback to qualify if a requirement depends on a newer WASM protocol or verified local signatures. First boot a pinned image, validate network identity, run the same fixture, then test a correct signer and a rejected signer. The earlier spike did not qualify Quickstart. Treat any switch as explicit and record the environment change.

## 4. Contracts, values and persistence

### Contract artifacts

1. Accept compiled WASM under the size limit. Validate WASM format and required Soroban metadata. Compute SHA-256 over the exact received bytes. Store bytes under a server-generated hash path. Use an atomic temporary file plus rename. Keep user filenames as display metadata only.
2. Extract the interface and required protocol with `stellar contract info interface --wasm <path> --output json` and `stellar contract info env-meta --wasm <path> --output json` or a verified SDK equivalent. Use a fixed executable, app-controlled path, bounded output and timeout. Keep the hash, normalized supported functions, types and raw source/spec evidence. If spec extraction fails, return a clear import error.
3. Bind deployed addresses to the environment or network in which they were observed. For public-testnet references look up the contract instance and WASM hash through the approved read route and retrieve its spec. A saved public address is sufficient for the initial catalog. Create an executable local deployment separately. Save the current hash alongside the reference so a public upgrade can be detected.
4. Generate input controls for `bool`, address, symbol, string, `u32`, `i32`, `u64`, `i64`, `u128` and `i128`. For advanced inputs accept one explicit base64-encoded SCVal, decode it server-side and check its shape against the function spec when supported. Return a clear unsupported-type error for cases outside the implemented subset. The first UI can group the remaining scalar controls under a single typed input component.

### Typed values and run storage

- Use a tagged JSON value with `type` and `value`. Preserve addresses as normalized Stellar strings, booleans as booleans, and integer values as canonical decimal strings. Convert integers to `BigInt` for arithmetic and check signedness and overflow for their declared width before SCVal encoding. Store timestamps in Unix seconds. Distinguish void, empty option and absent evidence. Encode DECIMAL display using explicit precision, including token stroops and Reflector price units.
- Persist one workspace, account labels and public addresses, environment configs, contract artifacts, deployment references, installed integration/version, saved variables/operations/scenarios, immutable scenario run inputs, and ordered step results in SQLite. Use versioned migrations and bound queries. A run retains the resolved parameter set, scenario version or revision digest, artifact hashes, operation versions, selected backend and accepted observation ID.
- Store fixture definitions and reports durably. Private worker IDs and receipts in reports are references to past execution. The scenario recreates runtime state by replaying setup. Persist step and submission transitions separately so a crash can be reported accurately. Keep an interrupted private run and its existing evidence in history.
- Enforce unique artifact hashes and per-scenario step IDs, workspace scoping in every lookup, and foreign keys between runs and step records. Store exact integers in JSON/text form. Store signing keys, API keys and auth tokens outside the database and artifact directory. Use bounded, redacted logs. Retain safe return XDR or RPC payload excerpts with their provenance.

## 5. Shared runner and app interface

### Scenario format

Use versioned JSON and an ordered step array. An integration install copies a pinned template, its variable definitions and real operation bindings into the workspace. Use an allowlisted handler registry. Each operation declares an ID, version, supported environment mode, input/output shapes, required capabilities and side-effect kind. Use a literal `{ "type": "i128", "value": "123" }` or a structured reference `{ "ref": "variables.threshold" }` or `{ "ref": "steps.deployConsumer.contractId" }`. Resolve only declared variables and earlier step outputs. Reject missing bindings, forward references, unknown keys and type mismatches during preflight when discoverable.

The first registry needs `sandbox.fund-native`, `contract.deploy`, `contract.simulate`, `contract.apply`, `reflector.capture`, `reflector.prepare-fixture` and the specific Trustless Work handlers once qualified. `reflector.prepare-fixture` should resolve and return typed data such as threshold, stressed price and fixture timestamps. Use `contract.apply` for the oracle setter so mutations use the general execution path. A read-only capture can instead occur before starting a sandbox run and be bound as an immutable observation ID. Both paths must have equivalent provenance.

Example invocation step within the private template. The `deployOracle`, `deployConsumer` and `prepareFixture` step IDs are defined earlier in the full scenario.

```json
{
  "id": "baseline",
  "operation": "contract.apply",
  "actor": "sandboxOperator",
  "inputs": {
    "contractId": { "ref": "steps.deployConsumer.contractId" },
    "function": { "type": "symbol", "value": "eligible" },
    "args": [
      { "ref": "steps.deployOracle.contractId" },
      { "ref": "steps.prepareFixture.threshold" },
      { "ref": "variables.maxAgeSeconds" }
    ]
  },
  "expect": {
    "status": "success",
    "assertions": [
      { "op": "eq", "output": "returnValue", "value": { "type": "bool", "value": true } }
    ]
  }
}
```

Support `eq`, `lt`, `lte`, `gt` and `gte` for the typed values the demos use. Use a small registry of pure preparation functions for data conversion and balance deltas. A contract rejection is an expected failure only when its phase and stable error code match the saved expectation. For a backend without a stable code for that path, report the negative assertion as unqualified until there is a documented match.

### Runner behavior and results

1. Freeze the scenario revision, input parameters and environment binding. Validate operation IDs and capabilities. Resolve each step's remaining bindings when its dependencies finish. Execute sequentially and record safe evidence before advancing.
2. Keep execution status and assertion status independent. Use execution statuses `success`, `failure`, `pending` and `unsupported`. Use assertion statuses `passed`, `failed` or `not_run`. Record skipped later steps when an unexpected failure, assertion mismatch or unresolved submission stops the run. A transaction may succeed and return a boolean `false`. A matched deliberate rejection passes the scenario step while preserving its failed execution status.
3. Record phase as applicable using `validation`, `setup`, `api`, `simulation`, `signing`, `submission`, `apply`, `confirmation` or `timeout`. Keep a stable SoroBox error key, optional backend error code, readable error detail, and optional diagnostic payload. An RPC rejection during simulation carries simulation evidence and may have no confirmed transaction hash.
4. Record origin/provenance for state and quote observations, receipt scope `private` or `public-testnet`, and estimated resources when exposed. Display public explorer links only for verified public-testnet transactions with a final status. Store the original hash where available for pending lookup.
5. Reset creates a new runtime. Rerun creates a new report using the saved scenario or a new revision. Earlier successful writes remain applied within the run when a later step stops execution. Avoid retrying state changes blindly. Persist both observed status and teardown outcome.

### CLI, API and UI

Use a small shared service layer. Names below are proposed local interfaces. Keep documented equivalents if repository conventions emerge.

| Interface | Purpose |
| --- | --- |
| `npm run check`, `npm run test`, `npm run build`, `npm run dev` | Type-check, run automated tests, build production assets and start the loopback workspace. |
| `npm run smoke:sandbox`, `npm run demo:reflector` | Run actual private acceptance probes and run the complete Reflector scenario. Select capture or replay explicitly. |
| `POST /api/artifacts`, `POST /api/contract-references` | Add a WASM artifact or verify and save a deployed public-testnet reference. Return spec and compatibility metadata. |
| `POST /api/environments/:id/reset`, `GET /api/environments/:id` | Rebuild an interactive runtime or inspect status and capabilities. Scope runtime records to the workspace. |
| `POST /api/environments/:id/actions` | Execute one validated operation such as local deploy, simulate or apply through the same service used by the runner. |
| `GET /api/integrations`, `POST /api/integrations/:id/install` | List the two curated integrations and install a versioned scenario template. Repeat installs must have predictable behavior and preserve edits. |
| `GET /api/scenarios`, `PUT /api/scenarios/:id`, `POST /api/scenarios/:id/runs` | List and save scenarios, and start a new run from the saved revision. Return a run ID for status polling. |
| `GET /api/runs/:id` | Return run status and ordered completed and pending steps. Include assertions, receipts, supported diagnostics, and an explicit environment label. |

Use minimal workspace screens for contracts, integrations/scenarios, and run results. Give the sandbox mode and trusted authorization a clear label. The scenario editor needs step order and adjustable input values. Start with working templates and supported add/remove/reorder actions. Add only the UI needed to upload an artifact, inspect its ABI, select inputs, run again and compare results in history. The inspector should link errors and previous state reads to the relevant step. Disable unsupported actions in the UI and reject them independently on the server.

## 6. Reflector reference and private fixture

### Capture and replay

Use Stellar testnet RPC at `https://soroban-testnet.stellar.org`. The verified external-exchanges oracle was `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`, with WASM hash `25fc306065cbb9b05461db78ec259802cb916053ba5b3ab911b0a72dd1a81439`. Verify the observed instance and code hash, query `base()`, `decimals()` and `lastprice(Other(BTC))` against a read-only client, and check the result matches BTC/USD at 14 decimal places for this fixture. Use a source account suitable for simulation. Capture the latest RPC simulation ledger, contract address and code hash, typed price, returned timestamp, capture time, exact result XDR and network. If the code hash or feed spec changes, require qualification of the new source before changing the pinned template. [Reflector testnet feed configuration](https://orchestrator-testnet.reflector.network/config) · [SEP-40](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0040.md)

For live capture reject missing quotes, a future timestamp, nonpositive prices, wrong precision/base, and observations older than the configured demo freshness limit. Use a 900-second freshness limit for this template as a starting default. Use explicit capture and replay actions. On live capture failure offer the stored observation with its real capture time. Replay still uses the private worker's normal startup route unless a separate offline state source has been qualified.

The December 8 spike verified this exact captured observation. Treat it as historical demo input, with its original testnet provenance. Commit a fixture JSON with these fields and retain the exact raw return. Additional captures may be stored separately.

| Field | Verified value |
| --- | --- |
| Asset and base | BTC/USD |
| Price and decimals | `4770010087415660149` and `14` |
| Source timestamp and capture timestamp | `1796761500` and `1796761736` |
| Simulation ledger and protocol | `6147617` and `30` |
| `lastprice` return SCVal XDR | `AAAAEQAAAAEAAAACAAAADwAAAAVwcmljZQAAAAAAAAoAAAAAAAAAAEIyeubjcL51AAAADwAAAAl0aW1lc3RhbXAAAAAAAAAFAAAAAGsYZ5w=` |

### Contracts and calculations

- **Test oracle WASM.** Model the SEP-40 subset with `Asset::Stellar(Address)`, `Asset::Other(Symbol)` and `PriceData { price: i128, timestamp: u64 }`. Implement `lastprice(asset) -> Option<PriceData>`, `decimals() -> u32` returning 14, and an explicit local setter such as `put(price: i128, timestamp: u64)` for the BTC fixture. A fresh deployment has no quote. This fixture is deployed only into the private test path.
- **Consumer WASM.** Implement `eligible(oracle: Address, threshold: i128, max_age: u64) -> bool`. Call the oracle contract's `lastprice(Other(BTC))`. Return false on a missing quote or future timestamp. For a valid timestamp compare both `ledger_timestamp - observation_timestamp <= max_age` and `price >= threshold` using exact integers. Guard subtraction by checking the ordering first. The app's assertion reads the actual return from the consumer.
- **Clock.** Read the effective private clock from Fork's `getLedgers` and check the timestamp observed by WASM in the smoke test. The pinned CLI adds a one-hour startup buffer. Let `capturedAge = observedAt - sourceTimestamp`, and rebase the local baseline timestamp to `workerTimestamp - capturedAge` when the age is valid. Define stale as `workerTimestamp - maxAgeSeconds - 1`. Check all values for underflow and store source and local timestamps separately. This models the freshness at capture time with the local clock. Fork startup and external inputs may differ across runs.
- **Price.** Use `threshold = baselinePrice * thresholdBps / 10000` and `shockedPrice = baselinePrice * 7000 / 10000` with `BigInt` truncation for positive prices and range-check before SCVal encoding. The default `thresholdBps` is 9000. The edited demo uses 6500. Keep the reference and overrides in the report as distinct observations.

### Exact scenario order

| Step | Operation and expected evidence |
| --- | --- |
| 1 | Bind the genuine observation. Start from a fresh runtime, fund a local actor and record the worker's ledger and time. |
| 2 | Upload and deploy the oracle and consumer. Save both contract IDs from actual deployment output. |
| 3 | Call the consumer before seeding. Expect `false` to show initial state. |
| 4 | Seed the baseline price and local fixture timestamp by committing the setter. Optionally read `lastprice` again to demonstrate the applied state. |
| 5 | Call the consumer. Expect `true` at the default threshold. |
| 6 | Apply the 30% price shock with the baseline fixture timestamp. Call the consumer and expect `false`. |
| 7 | Restore the baseline price with the stale timestamp and call the consumer. Expect `false`. |
| 8 | Save the scenario with a 6500 bps threshold and adjust the stress assertion to expect `true`. Rerun from a new worker. Expect baseline `true`, stress `true`, stale `false`. The prior run remains unchanged. |

Assert that two workers can run simultaneously and one worker's populated oracle state stays absent from the other's freshly deployed oracle. The demo should show actual consumer calls and label each synthetic local input.

## 7. Trustless Work public-testnet collection

The December 8 spike reached the testnet OpenAPI v1.0 and received HTTP `401` for an unauthenticated deploy. A working project key, funded identities, deployed escrow ABI and signed lifecycle remain to be verified. Keep the UI conditional on available credentials. Use only dedicated test identities and assets. Keep the key server-side, for example in `SOROBOX_TW_TESTNET_API_KEY`, and use an explicit signing source selected by role. The verified testnet USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` reported 7 decimals. Pin the actual asset and check its decimals and required trustlines again when provisioning. [Testnet OpenAPI](https://dev.api.trustlesswork.com/docs-json) · [Key provisioning](https://docs.trustlesswork.com/trustless-work/introduction/developer-resources/request-api-key) · [Testnet tokens](https://docs.trustlesswork.com/trustless-work/introduction/stellar-and-soroban-the-backbone-of-trustless-work/testnet-tokens)

### Prerequisites

1. Set up XLM for fees and reserves plus test-USDC balances and trustlines for accounts that send or receive the asset. Bind the documented deployer, funder, provider, approver, release signer, recipient and any required platform or dispute-role addresses. Use distinct test identities where relevant to the demonstration. Confirm the actual deployed ABI and flow before binding role assumptions.
2. Fix destinations to `https://dev.api.trustlesswork.com` and official public Stellar testnet RPC. Verify the actual RPC network passphrase and service configuration before enabling writes. Envelope XDR by itself does not establish a network. Decode returned unsigned XDR in the verified testnet context and validate intended source, operation, target, relevant payload and authorization requirements before signing. Handle any non-source Soroban authorization entries with the supported signer flow.
3. Serialize submissions for a source account. Record the intended hash and submission attempt before retry can become necessary. On ambiguous submission, query the persisted hash via testnet RPC. Leave the run pending or interrupted when final status is unknown. Never alter a signed XDR without preparing and signing again.

### One milestone and one release

| Step | Integration action | Evidence or assertion |
| --- | --- | --- |
| 1 | Create via `POST /deployer/single-release` using a fresh engagement ID. Follow the verified prepare/sign/submit path. | Confirm the terminal public transaction and save the real escrow contract address for later steps. Pin its observed WASM hash and spec. |
| 2 | Fund via `POST /escrow/single-release/fund-escrow` using the verified funder. | Assert actual amount received by the escrow through a token balance or on-chain state read. |
| 3 | Mark the single milestone complete via `POST /escrow/single-release/change-milestone-status` as the provider. | Assert observed completion. |
| 4 | Approve via `POST /escrow/single-release/approve-milestone` as the approver. | Assert approval and record pre-release escrow and receiver balances. |
| 5 | Exercise an incorrect release role on the verified deployed contract. Prefer direct testnet simulation against the actual ABI if the API refuses to construct the call. | Assert stage and actual contract error. Check release flag and balances remain unchanged. The inspected source uses contract error 4 for a wrong release-role argument. Verify the deployed behavior before using that code. Label any HTTP-only rejection as API evidence. |
| 6 | Release via `POST /escrow/single-release/release-funds` as the verified release signer. | Read the released flag and post-release balances. Assert recipient delta from actual values after the observed contract fees and rounding. Verify final public receipts and attach explorer links for the emitted hashes. |

The documented submission helper is `POST /helper/send-transaction`. Verify its exact data format and hash response using the current API before choosing it as the submission path. Use the on-chain testnet receipt for final outcome. Escrow inspection can use the verified deployed `get_escrow` ABI or the documented read helper when appropriate. Anchor important assertions in public RPC state and receipts. Keep any indexed API view labeled with its origin. Start a new escrow on rerun and save the previous run as immutable evidence.

If credentials or the supported signer path are blocked, keep the completed sandbox intact and record the precise public-flow blocker. A verified direct testnet deployment can qualify as a fallback only after the same lifecycle and negative case pass. Synthetic escrows and placeholder hashes are unsuitable for the submission demo.

## 8. Verification and delivery

### Automated checks

| Area | Required check |
| --- | --- |
| Typed inputs | Integer bounds, signedness, exact price arithmetic, address validation, unsupported SCVal shape, WASM size, artifact hash and protocol mismatch. |
| Scenario engine | Ordered bindings, unknown and forward references, environment restrictions, stable expected-failure match, unrelated failure rejection, boolean `false` distinct from a failing execution, stop on unexpected failure and immutable historical inputs. |
| Private runtime | Real upload/deploy/simulate/apply across two workers, simulation non-mutation, sequential state, restart/reset, worker teardown on failure, no public instance created, and no public write path through the relay. |
| Reflector | Decode genuine reference metadata and return XDR. Test missing, stale and future observations. Run real local baseline, shock, stale and edited-threshold cases. Verify local timestamps and preserved provenance in the report. |
| Persistence and UI | Install a template, upload/ref a contract, edit a scenario, run, restart the app and rerun. Verify the old report retains the old values. Confirm capability checks work both in UI and server. |
| Public adapter | Exercise only when configured with dedicated testnet roles and key. Verify destination, ABI, receipts, balance checks, correct negative phase and safe pending reconciliation. Report unavailable credentials as a skipped external test with reason. |

Use unit tests for deterministic parsing, resolver and assertion logic. Use real workers for runtime tests. Mocked adapters may test orchestration but cannot substantiate any network or runtime claims. Keep the normal test command free of public mutations. Gate the public smoke command behind explicit testnet configuration and confirmation of dedicated test identities.

### Demo checklist

1. Run the setup steps from a clean checkout. Report exact tool and dependency versions and pinned artifact/worker hashes. Provide commands to start locally, build the contracts, run private smoke, capture or replay the quote, and open the workspace.
2. Install Reflector, upload or select the compiled consumer, run the collection and show the real return and assertion evidence. Save a changed threshold, rerun in a fresh environment, and show the changed result. Identify the quote's network and capture time and label the local receipt and overrides.
3. When qualified, install Trustless Work, show the testnet actors and run the saved escrow lifecycle. If public confirmation is slow, use a clearly labeled completed run and execute a fresh step with actual evidence.
4. Document supported and unsupported capabilities, upstream credit, fixture clock behavior, the difference between simulation and apply, constraints on local trusted authorization, and remaining prerequisites. Keep reusable scripts and examples credential-free.

### Deferred work

General live state imports and historical forks, arbitrary privileged RPC access, broad balance/storage/code editors, ledger time-travel UI, faithful TTL/archival testing, snapshot branching and multi-tenant hosting belong after the sandbox and both collections work. A pinned Fork ledger number changes local ledger context. Live lazy reads can still come from different upstream ledgers. Qualify consistent historical state and replay as their own projects. [Fork ledger configuration](https://github.com/lobotomoe/soroban-fork/blob/4c42410df21711fb49d7b936e0017b35b3d933f0/src/lib.rs)

### Prior spike artifacts on the original machine

The disposable probe was stored in `/tmp/sorobox-spike.buH8xg/`. If present, refer to `fork/Cargo.lock`, `fixture/`, `private-probe.mjs`, `ref-testnet.jsonl` and `private-fork-rerun.jsonl` for exact inputs and evidence. Verify the Fork lock SHA-256 against the [validation log](p0-implementation-plan.md#validation-log-december-8-2026). The repository build must work independently of that directory. Use the pinned upstream checkout and the recorded fixture behavior to reconstruct and requalify any missing pieces.

## 9. First task for the implementation agent

Implement Slice A as a small runnable CLI path. Pin and build Fork, create the private routing boundary and worker lifecycle, compile the oracle and consumer fixtures, and prove actual deploy plus sequential state application in two environments. Document one command to rerun the check and record the observed outputs and limits. Present the private-state checkpoint for confirmation before starting the Reflector baseline.
