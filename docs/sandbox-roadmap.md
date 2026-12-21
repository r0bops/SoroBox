# SoroBox sandbox roadmap

Build the private Soroban sandbox first. A developer should be able to bring a compiled contract, create controlled conditions, run several transactions against the resulting state, inspect the evidence, and reproduce the experiment from a clean environment. Build the [Stage 2 Smart Contract Playground](stage-2-smart-contract-playground.md) first. Use Reflector as the first integration in Stage 3. Trustless Work follows as the first public-testnet collection once the scenario runner can support it. This roadmap sets the build order. The [P0 plan and validation log](p0-implementation-plan.md) records the broader submission scope and the completed runtime spike.

## Build order

| Milestone | What the sandbox should contain | Exit criterion |
| --- | --- | --- |
| **1. Private state and isolation** | Prove private deployment, simulation, apply, reset and teardown with the fixed Statebox fixture in the CLI and manual dashboard. | A committed write is visible to the next call. Simulation leaves state unchanged. A second environment starts clean. All writes stay local and teardown terminates the worker. An incompatible artifact produces a clear error. |
| **2. Smart Contract Playground** | A contract panel for uploaded and deployed contracts, an environment panel for actors and fixture inputs, an ordered scenario editor, and a run inspector. Support common spec-derived input types with unsupported signatures clearly identified. Add named step outputs, equality and comparison assertions, expected failures matched by stage and code, and run history. Show selected before-and-after state reads and the resource estimates the backend returns. | A developer can upload their own compatible contract, run a multi-step scenario, restart the app, change a parameter, and rerun it. The inspector explains where a failure occurred and which writes were already applied. |
| **3. Reproducible fixtures and Reflector** | Save the backend version, artifact hashes, accounts and starting balances, ordered setup operations, typed inputs, clock assumptions and captured external data. Rebuild into a fresh environment on rerun. Capture a genuine Reflector quote read-only, seed a local test oracle and run a separate WASM consumer. | The consumer passes at baseline and rejects a price shock and a stale timestamp. Editing a saved threshold changes the stressed result. The saved quote, original timestamp, synthetic inputs and local execution results are distinguishable in the report. |
| **4. Signed private execution** | Qualify a pinned Stellar Quickstart image in standalone mode as a parallel engineering spike. Run the same fixtures and test a correctly signed call, a missing or wrong signer, newer supported WASM, and the resulting receipts. Expose it in the workspace after qualification. | A clean private instance runs supported newer artifacts and demonstrably enforces the signatures required by the tested transaction and contract. Record which backend and protocol produced each result. |
| **5. Connected forks and reusable state** | Import specific deployed contracts and their dependencies from an approved read-only source. Add provenance and an explicit state policy. Follow with exportable fixtures, baseline/stress comparison, and checkpoint or branch support where restore semantics can be tested. | A selected contract passes compatibility and dependency checks. A captured fixture can rerun with upstream reads disabled and fails clearly on an uncaptured dependency. A restored checkpoint passes separate state, clock and isolation tests before it becomes a supported feature. |

Use the proven Fork path for Stage 2. Keep the standalone Quickstart investigation separate. Schedule the signed Trustless Work lifecycle on public testnet after the private playground and Reflector integration. The escrow API key and role-account setup can proceed independently. [Stellar Quickstart](https://github.com/stellar/quickstart)

## What to take from Soroban Fork

The tested Fork v0.9.5 build executed the custom oracle and consumer at Protocol 25. Public testnet reported Protocol 30, and the two tested Reflector WASMs required Protocol 28 and failed inside Fork. Fork accepted unsigned local envelopes in trusted apply mode. The first backend is therefore suitable for the controlled fixture and for uploaded artifacts that pass its compatibility checks. The live Reflector observation comes from public RPC. [Validation log](p0-implementation-plan.md#validation-log-december-8-2026) · [Pinned Fork source](https://github.com/lobotomoe/soroban-fork/tree/4c42410df21711fb49d7b936e0017b35b3d933f0)

| Upstream capability | SoroBox decision |
| --- | --- |
| **Host execution, upload/deploy, simulation and stateful apply** | Use in the first release through an internal adapter. Report actual status, typed returns, local receipt identifiers and supported diagnostics. Treat resource fields as estimates. Show selected state changes via explicit reads because the pinned Fork receipts omit per-transaction state changes and event history. |
| **`fork_setBalance`** | Use internally for native XLM setup. Expose a scoped funding action for the current environment. Qualify classic trustlines and Soroban token changes separately before offering a general balance editor. |
| **`fork_closeLedgers` and clock configuration** | Add a controlled clock only once tests verify the ledger sequence and timestamp seen by WASM. Use explicit local fixture timestamps for the first oracle scenario. Test expiration, archival and restoration separately against a backend that supports those semantics. |
| **`fork_setStorage`, `fork_setLedgerEntry`, `fork_setCode` and `fork_etch`** | Keep these as internal candidates for later advanced tests. Start with ordinary deploy and typed fixture contract calls. Add a specific override when its effect, scope and audit record can be verified. |
| **Lazy upstream ledger reads** | Add as an opt-in mode after the fixture workflow. Show source network, contract/code hash, observed upstream ledger where available, and effective execution protocol. Use an allowlist and route writes exclusively to the private environment. |
| **Cache, ledger pinning and historical state** | Start with reset-and-rebuild. The Fork cache helps avoid repeated reads. A pinned ledger changes local ledger context while uncached entries can still come from the latest upstream state. A point-in-time fork requires a consistent historical data source and validation against known ledger state. |

[Fork RPC handlers](https://github.com/lobotomoe/soroban-fork/blob/4c42410df21711fb49d7b936e0017b35b3d933f0/src/server/handlers.rs) · [Fork ledger configuration](https://github.com/lobotomoe/soroban-fork/blob/4c42410df21711fb49d7b936e0017b35b3d933f0/src/lib.rs)

### If SoroBox offers “Fork from network”

The minimum useful version imports a selected contract and its required state into a disposable local environment. It tells the developer which artifacts are compatible, what upstream state was read, and which local writes or overrides were applied. A live fork can observe state from different ledgers. Add reproducible captured-state runs as a distinct option with a recorded dependency set and a clear error on uncaptured reads. Reserve an “as of ledger” selector for a backend that can provide consistent historical state.

### Whether to fork the upstream code

Pin Soroban Fork as a dependency first. SoroBox owns environment orchestration, the execution adapter, fixture definitions, scenarios and the inspector. Make small upstream patches only for measured blockers such as stable error fields, explicit clock configuration or a reproducible build. Reuse a qualified standalone backend for signed execution and newer protocol coverage. Revisit a maintained upstream fork only if an essential workflow still lacks a viable backend. Keep upstream notices with any redistributed code.

## First-release acceptance

- Two environments can deploy the same fixture independently. A write in one is absent from the other, a reset restores the known baseline, and the public network has no deployment from the private run.
- The pinned runner passes the baseline, price shock, stale quote and edited-threshold cases. It records exact fixed-point values and both source and fixture timestamps.
- Unsupported WASM or backend operations produce clear errors. The inspector labels trusted execution and shows only evidence the selected backend supplied.
- The worker runs with isolated state, approved outbound read routes, CPU/memory/time and upload limits, and a private RPC endpoint. The app enforces destination and backend independently of the passphrase. Qualification verifies that the browser cannot call privileged Fork methods and that no public route can receive a private write.
- Setup is reproducible from a clean checkout. The first release is complete when another developer can bring a compatible WASM contract, create a scenario, see why it passed or failed, and rerun it from a clean environment.


## Implementation update · 20 December 2026

The stage numbers, URLs and historical validation reports remain meaningful.
Additional local work is tracked per numbered item in
[implementation status](implementation-status.md) and
[product roadmap progress](product-roadmap/progress.md):

- Stage 5 capture/offline replay, durable checkpoints/branches, comparison,
  typed private overrides and local historical datasets are implemented and
  evidenced by `ops/fixture-smoke.mjs`, `ops/state-smoke.mjs` and
  `ops/history-smoke.mjs`.
- The roadmap slices add: CLI manifest/build/test/compare/report/bundle commands
  with exit codes `0/1/2/3/130` and policy/budgets; immutable scenario revisions
  (SQLite schema v6); test suites and case matrices; version/ABI comparison,
  paired A/B runs and upgrade experiments; Inspector and Comparisons UI;
  bounded relay faults and portable branches; debug-bundle preview/import and
  offline replay with redaction; eight bundled collections; desktop scheduled
  backups, restore preview (new profile by default), folder grants with Rust
  build/watch IPC and offline-default readiness; and the five onboarding paths.
- The six newer collections (Blend, Soroswap, Aquarius, DeFindex, OpenZeppelin
  and Stellar Asset Contracts) are synthetic local fixtures modelling workflows,
  not upstream bytecode; their local fixture artifacts live under
  `contracts/wasm/` and public testnet flows are disabled. Reflector live
  capture is read-only; Trustless Work's local fixture is labelled local.
- CI adds an offline CLI smoke and keeps trusted Docker worker, compatibility,
  read-only Reflector testnet and protected release-signing jobs separate.
  `docs/cli-workflow.md` and `docs/migration-recovery.md` document commands,
  policy, compatibility, backups and recovery. The hosted CI workflow run has
  not been verified from this checkout.
- Remaining gates stay explicit and open: 01c Fibonacci normal host budget
  blocked; 07d/07e host-enforced wallet/multisig positive paths blocked on the
  pinned source-signature Fork; TTL expiry/archival/restoration metadata-only on
  the pinned Fork; connected archival provider not qualified (local archive
  adapter only); standalone Quickstart image unqualified; public Trustless Work
  testnet lifecycle disabled and requiring fresh explicit approval per
  signing/submission plus dedicated identities/credentials; native Windows 11/
  WSL2 install/update untested; production signing/publication absent. Linux
  AppImage and archive tests passed locally. Hosted CI is unverified and
  the newcomer five-minute timing participant gate remains open.
- No completed gate was obtained by raising default limits, changing pinned
  fixtures, or treating trusted-local role checks as cryptographic wallet
  verification. Nothing was committed, pushed or published.
