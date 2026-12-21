# SoroBox product specification

For the next twelve milestones, follow the [daily development specification](product-roadmap/spec.md), [implementation plan](product-roadmap/implementation-plan.md) and [DeepSeek prompt](product-roadmap/DEEPSEEK.md). They define the current work order. The original release commitments below remain separate acceptance gates.

SoroBox is a free, open-source testing workspace for Stellar and Soroban. It lets developers import contracts, configure actors and environments, run reusable multi-transaction scenarios, inspect real execution evidence, and rerun with changed inputs.

**Build the entire product in independently verifiable parts.** Keep Stage 1 as the private execution regression suite. Build the [Stage 2 Smart Contract Playground](stage-2-smart-contract-playground.md) for uploaded contracts and reusable scenarios. Use Reflector as the first integration in Stage 3. Add Trustless Work as a separate, signed public-testnet collection through the same runner. Each implementation checkpoint ends with an observed result for the project owner to review and confirm before the next checkpoint begins.

This document defines the full product, release scope, and acceptance checkpoints. The [builder specification](builder-spec.md) supplies concrete P0 interfaces, commands, runtime design and fixture details. The [sandbox roadmap](sandbox-roadmap.md) explains the longer-term Fork decisions. The [P0 plan and validation log](p0-implementation-plan.md) records observed evidence and blockers. The original product brief remains the source for product intent. The Stage 2 brief records the original Playground implementation order.

## 1. Product goals and scope

### Users and jobs

- **Soroban application developers** need to bring their own WASM, recreate initial state, test interactions with protocol contracts, and identify which call changed an outcome.
- **Protocol teams** need reusable integration collections that declare their roles, inputs, dependencies and expected outcomes. The first packages are maintained in SoroBox.
- **Hackathon teams and educators** need an executable starting point and a clean reset for each run.
- **Later users** include engineering teams and agents that run the same saved scenarios in CI, from a CLI, or through programmatic interfaces.

The core workflow is **discover → configure → compose → run → inspect → rerun**. A workspace holds the configuration and evidence. A scenario is an ordered, versioned collection. An environment configuration describes where and how it can run. A runtime is the actual worker or public network context for a particular execution.

### Release commitment

| Release | Scope |
| --- | --- |
| **P0 private sandbox** | One self-hosted workspace with compiled WASM upload, deployed contract references, isolated runs, typed operations, saved scenarios, assertions, reports and the working Reflector collection. Start with a CLI vertical slice and deliver a small UI after execution is proven. |
| **P0 complete hackathon product** | The private sandbox plus the separate Trustless Work public-testnet collection, two installable integration packages, account/asset helpers needed for the demos, clean-checkout setup, test commands and an evidence-backed capability matrix. |
| **P1 reusable testing product** | Portable scenarios, run comparison, multiple workspaces, richer presets, repeatable packaging and an additional integration only after the first two are reliable. Add better diagnostics and controls where a qualified backend supports them. |
| **Future product** | Verified private signing, connected network forks, captured state and branching, automation and CI, collaboration, community publishing, supported historical and lifecycle testing, and qualified hosted execution. Each capability has a separate release bar in Section 9. |

Keep the first product focused on developer testing, with no mainnet writes or real-fund custody. Full IDE features, a new VM, a general indexer, protocol marketplace infrastructure, AI workflows and billing sit outside the initial product. Publishing and hosted execution are later capabilities with separate dependencies. The original SoroBox code uses the repository's Apache-2.0 license. Preserve applicable upstream notices.

## 2. Workspace and user experience

### Workspace

The workspace holds its name and description, artifact library, deployment references, test identities, variables, environment configurations, integration installs, saved operations, scenarios and run history. P0 uses one workspace. Reopening it after a restart restores configuration and reports. Private runtime state is recreated from fixture steps.

| Area | Main actions | Evidence or feedback |
| --- | --- | --- |
| **Contracts** | Upload compiled WASM, add a supported deployed address, inspect functions, deploy to the selected private environment, and save an invocation. | SHA-256, source, network or runtime, required/effective protocol, contract spec, compatibility status and deployment result. |
| **Accounts and variables** | Assign sandbox actors and testnet roles, configure typed parameters, inspect required funds/trustlines and choose environment-specific values. | Public addresses and labels, signer readiness, exact units, and missing prerequisite messages. |
| **Integrations** | Browse and install a versioned Reflector or Trustless Work package into the workspace. | Source, supported modes, tested operations, ABI or version constraints and setup prerequisites. |
| **Scenarios** | Open an installed template or create a linear collection. Add, remove, reorder and configure steps, choose actors, bind earlier outputs and edit assertions. Save, run and rerun. | Preflight errors at the relevant step, selected mode, step progress, final assertion summary and saved history. |
| **Environments** | Select private or public testnet, start/reset a private worker, inspect supported controls and resolve funding or startup errors. | Backend and version, source and execution protocol where applicable, authorization mode, clock context, expiry and runtime state. |
| **Run inspector** | Inspect return values, errors, source observations, state reads, available resource fields and receipts. Navigate to the originating step. | Execution status and assertion status shown separately. Visible reason when a field is unavailable. Explorer links for appropriate public testnet receipts. |

Use one ordered step list and a contextual inspector. Show environment labels where users deploy, simulate or submit. A user can see why a required signer, unsupported type, expired runtime or protocol mismatch prevents the action. Support keyboard navigation and status text that is readable without relying on color.

### Contracts and identities

- Store compiled WASM by content hash with extracted contract spec, protocol metadata, label and version. Optional source files are references. The developer compiles externally.
- A deployed reference stores network or runtime scope, address and observed WASM hash where available. Address import reads the spec and records compatibility. Locally deploying a WASM creates a distinct private deployment.
- Generate forms for supported common types. Accept one explicit typed SCVal/XDR input for advanced parameters that the adapter can verify. Neither ABI discovery nor raw input establishes an operation's authorization or storage semantics.
- Model sandbox actors and public-testnet actors separately. Store public identifiers and signer references. The signing implementation uses a supported wallet or configured test-only signing source, with keys outside workspace persistence.
- For P0 only add funding and token balance helpers required for the two collections. Private balance changes apply only to the selected qualified environment. Public funding uses supported testnet funding and trustline procedures.

### Integrations

An integration package has a stable ID, version, upstream source, supported environments, tested deployment references or compatibility range, declared operations, input/output schemas, role and asset prerequisites, capabilities, and scenario templates. An install must create executable operations and configurable templates. Repeated install preserves user edits. An upgrade may offer a new template revision while existing scenarios and evidence retain their resolved version.

Use declarative manifests with handlers from the built-in allowed registry. Custom contract calls use the same typed execution path as integration steps. After P0, additional packages can include protocols such as Blend, Aquarius, DeFindex or Soroswap when a verified scenario justifies them. Package publication and untrusted package code require a separate distribution/security design.

## 3. Execution environments

| Property | Private sandbox | Public Stellar testnet |
| --- | --- | --- |
| Execution target | Isolated worker using a qualified backend | Real testnet using Stellar SDK/RPC and a supported protocol API where needed |
| Typical workflow | Deploy fixture WASM, apply sequential writes, change controlled inputs and rebuild state | Prepare, validate, sign, submit and confirm real transactions with test identities |
| Authorization | Clearly identified trusted mode on pinned Fork. Verified signing is a separate backend capability. | Real network signatures and applicable Soroban authorization |
| Data source | Local state plus declared upstream reads where supported | Shared public state and actual protocol data |
| Rerun | Fresh runtime built from recorded fixture inputs | Fresh escrow/deployment where the scenario needs initial state, or current verified public state |
| Outcome evidence | Local return, status and receipt, selected reads and optional diagnostics | Confirmed testnet hash and status, actual state and supported RPC evidence |
| Overrides | Only tested capabilities, initially native XLM setup and the local fixture oracle setter | Testnet operations and test asset funding only |

In the product, **Simulate** means preview without committing ledger writes. **Apply** commits to a private worker. **Submit to testnet** sends a real signed public-testnet transaction. Run mode sets the destination. A read-only external quote may become input data for a private run. A scenario's write steps stay in one environment. Private errors end on the private path.

### Fork support and decisions

Use Soroban Fork as a pinned, replaceable dependency behind an internal adapter. The December 8 spike proved local upload and deployment of two custom WASMs, sequential mutation, fixture isolation between two loopback workers, and distinguishable baseline, shock and stale outcomes. It verified trusted authorization mode. The pinned Fork executed at Protocol 25 while the queried testnet reported Protocol 30. The two tested live Reflector WASMs required Protocol 28 and failed inside that Fork. The fixture uses a genuine public quote and compatible local contracts. The app-level isolation boundary and signed Quickstart alternative still require qualification. [Recorded runtime evidence](p0-implementation-plan.md#validation-log-december-8-2026)

| Capability | Product decision |
| --- | --- |
| Soroban Host, upload/deploy, simulate/apply and local receipt | Reuse for the first fixture on compatible WASM. Qualify the actual application route before advertising it. |
| `fork_setBalance` | Use internally for native XLM setup on a managed sandbox actor. Qualify other assets and trustlines separately. |
| Oracle override | Use a normal setter call on the local test oracle. Preserve the provenance of both the genuine seed and synthetic changes. |
| `fork_closeLedgers` and clock configuration | Future controlled-time capability after measuring what WASM observes and what state lifecycle behavior actually occurs. Use explicit fixture timestamps first. |
| Raw storage, ledger entries, code installation and `fork_etch` | Future scoped controls behind backend capabilities and auditable scenario steps. The P0 fixture uses normal deploy and typed calls. |
| Lazy public-state imports | Future opt-in connected mode for specific supported contracts and dependencies. Record provenance and keep public access read-only. |
| Checkpoints and historical forks | Reset-and-rebuild for P0. Qualify captured-state replay, checkpoint consistency, and a historical provider as distinct capabilities. A pinned ledger context alone cannot prove point-in-time state. |
| Quickstart | Qualify a pinned standalone image if newer WASM or verified signatures become required. Compare the same fixture and verify both authorized and rejected signing cases. Keep mode selection explicit. |

Patch upstream only for an evidenced blocker that a small change can resolve. SoroBox owns lifecycle and isolation, artifact and identity management, integration packages, the runner, assertions, reports and surfaces. Reuse the Stellar SDK and CLI for XDR, official contract specs and network interaction.

## 4. Scenarios, evidence and system boundaries

### Scenario contract

Keep a versioned, ordered JSON format with scenario metadata, environment requirement, actor bindings, typed/default parameters, operation IDs and versions, steps and assertions. The versioned registry describes supported modes, capability requirements, inputs, outputs and whether an operation reads, simulates or writes. The detailed format and example live in the [builder specification](builder-spec.md#5-shared-runner-and-app-interface).

- Resolve literal values, declared variables and outputs from earlier steps. Validate references and capability compatibility before execution when possible. No arbitrary expression evaluation is needed.
- Support read, simulate, invoke/apply/submit, fund, local oracle setup and assertions. Deploy may be a fixture or explicit step. Each stateful step waits for the prior result before using it.
- Record separate execution and assertion statuses. A successful call returning `false` supplies a legitimate output. An expected rejection passes its assertion only if the configured phase and recognized error match.
- Stop on unexpected failure or ambiguous write outcome and record skipped steps. Earlier committed writes remain observable. A failed step does not roll back the collection. Resolve a pending submission by looking up its original hash before offering a new attempt.
- Save a new run with frozen parameters, environment identity, versions and evidence. Changes to the template, artifact or parameters produce a new revision or run snapshot. Reset creates new private state. Comparing old and new runs remains possible after edits.

### Data and evidence contract

| Records | Required information |
| --- | --- |
| Workspace resources | Workspace ID, artifact hash and spec, deployment address and scope, public account IDs and role bindings, typed variables, installed versions and saved operations. |
| Environment configuration and runtime | Backend, config version, approved endpoint reference, network, supported capabilities, worker/run owner and ID, lifecycle and expiry. Capture effective protocol and clock when known. |
| Scenario revision and run | Schema and operation versions, ordered steps, input snapshot, artifact/deployment references, source observations, actor and environment bindings, start/end, outcome and teardown state. |
| Step evidence | Status, assertion state, actual output/return XDR where safe, failure phase and stable code if available, diagnostics, public or private receipt ID and state/resource evidence. |
| Observation or override | Network, source and contract/hash where known, ledger and timestamp, observed time, integer value and precision, plus which run locally applied an override. |

Keep exact integer amounts and prices in appropriately typed decimal strings at storage and API boundaries. Use explicit decimal units and checked arithmetic. Distinguish null results, missing values and unsupported fields. Label resource estimates, synthetic values and receipt scope. Retain safe bounded raw evidence without putting keys, full credentials, or private connection strings in logs or exports.

### Architecture

Keep one shared application core behind the web UI and CLI. Use the operation registry to resolve scenario steps and the execution adapter to enforce capability and destination before calling a backend. Persist metadata in SQLite and store WASM by hash on disk for the single-user release. Keep credential resolution and approved endpoint configuration in the backend. The environment supervisor owns worker lifecycle and cleanup.

```mermaid
flowchart LR
    UI[Workspace UI] --> App[SoroBox service]
    CLI[Local CLI] --> App
    App --> Store[(Workspace and run records)]
    App --> Runner[Scenario runner and registry]
    Runner --> Private[Private execution adapter]
    Runner --> Testnet[Public testnet adapter]
    Runner --> Quotes[Read-only quote client]
    Private --> Worker[Isolated Fork worker]
    Private -. qualified alternative .-> Quickstart[Standalone Quickstart]
    Testnet --> Stellar[Stellar testnet and Trustless Work]
    Quotes --> Reflector[Reflector feed]
```

## 5. P0 acceptance collections

### Reflector price conditions

Install Reflector in the workspace. Capture a valid BTC/USD quote through the supported public testnet deployment, or select a recorded genuine observation for replay. Show price and decimals, source timestamp, observed time, network, contract/hash and available ledger evidence. Deploy a compatible local SEP-40-subset test oracle and a separate consumer WASM. Bind actual deployment IDs to later steps.

| Scenario | Setup and expected outcome |
| --- | --- |
| **Private state sanity** | On a fresh worker, a setter simulation leaves state empty. A committed setter updates the next call. A second worker stays empty, and reset returns the first worker to the expected initial state. Prove private route and teardown. |
| **Reflector baseline** | The fresh consumer returns `false` with no quote. Seeding a fresh genuine reference in the local oracle makes the consumer return `true` at the default threshold. The result comes from the deployed WASM invocation. |
| **Price shock** | Commit a 30% lower synthetic price while retaining baseline freshness. At the 90% threshold, the consumer returns `false`. Report the original, override, and threshold in fixed-point units. |
| **Stale quote** | Restore the baseline price with a timestamp beyond the permitted age. The consumer returns `false`. Evidence shows the case differs in age while the restored price is sufficient. |
| **Changed-threshold rerun** | On a new worker use the saved reference and a 65% threshold. The consumer accepts the same stressed price. The stale case still rejects. The prior report retains the prior threshold and outcomes. |

The private clock may differ from public time. Preserve the public observation and show any fixture timestamp adjustment separately. Cover missing and future-dated quotes and precision mismatch. The saved genuine quote can replay if a new live capture is unavailable. That replay remains subject to the worker's separately documented startup dependencies. See [the concrete Reflector fixture](builder-spec.md#6-reflector-reference-and-private-fixture).

### Trustless Work signed escrow

Install a one-milestone, single-release testnet collection. Provision a project key, role-specific test identities, fees and required test asset balances/trustlines. Verify the deployed ABI and required operations against genuine evidence. Create a fresh escrow and bind the actual returned address. Fund and inspect the escrow, complete as provider, and approve as approver.

Before authorized release, exercise a wrong release role via the verified deployed interface. Assert the actual phase and contract error. Confirm no release or balance change. If the hosted API refuses construction, classify the HTTP response as API evidence and use a verified direct invocation path for the contract-level case. A contract simulation rejection and a finalized on-chain rejection are distinct outcomes.

Release using the supported signer path. Assert released status, the escrow balance, and the recipient delta after actual fees and rounding. Display real finalized testnet hashes with explorer links. Rerun with a fresh engagement ID and edited parameter. Credential and signer access remained unresolved in the spike. An unqualified public flow stays visibly blocked. See [the concrete escrow steps](builder-spec.md#7-trustless-work-public-testnet-collection).

## 6. Build parts and confirmation checkpoints

Implement the currently approved checkpoint and present the actual evidence before starting the next one. Previous spikes inform technical choices and supply reference evidence. Each checkpoint still needs a run through the delivered code. Within an active checkpoint, fix regressions and rerun as needed. If the outcome differs, explain the discrepancy and keep the next checkpoint pending.

The original checkpoint numbers are retained for continuity with existing reports. They identify evidence records independently of product stages. Complete Stage 2.1 through 2.5 in order before starting the original Reflector checkpoints 2–5 in Stage 3.

| Checkpoint | Implement and run | Present for confirmation |
| --- | --- | --- |
| **1. Private state and isolation** | Builder Slice A. Pin Fork, wire the routing boundary, create two disposable workers, upload and deploy a compatible fixture, compare simulate and apply, and reset. Exercise unsupported WASM plus timeout or failed startup cleanup. | Worker and host versions, actual contract outputs before simulation, after simulation and after apply, state from the second worker, reset output, teardown and egress checks. |
| **Stage 2.1–2.5 · Smart Contract Playground** | Follow the [implementation brief](stage-2-smart-contract-playground.md) one milestone at a time. | Verified interfaces, private deployment, simulated and applied results, reset, actors and reproducible scenario history. |
| **2. Reflector baseline** | Start Builder Slice B. Verify the read-only quote, deploy and seed the local oracle, then call the consumer before and after seeding. | Actual quote metadata and local timestamps. Consumer outputs `false` then `true`, with receipt scope and contract IDs. |
| **3. Reflector price shock** | Starting from a fresh baseline, keep timestamp and freshness window fixed while replacing the price with the scenario's 30% shock. | The committed change, observed local price, threshold comparison and actual consumer `false`. |
| **4. Reflector stale quote** | Restore the passing price and cross the configured age limit. | Age and price evidence that isolates the stale condition, plus the actual consumer `false`. |
| **5. Reflector edited rerun** | Use a new worker and the same recorded observation, apply the saved threshold change and run the collection again. | Immutable before/after inputs and results. Stress changes from `false` to `true` and stale stays `false`. Show why the fresh worker produced the changed behavior. |
| **6. Workspace and shared runner** | Builder Slice C. Implement the operation registry, minimal UI and persistence. Run the confirmed Reflector steps through the real workspace. | Install, upload, edit, run, restart and rerun from saved configuration. Show earlier reports, user-visible states and server-side capability rejections. |
| **7. Trustless Work create and fund** | Start Builder Slice D once the testnet key, supported role signers and funded identities are verified. Run create and fund through the public adapter. | Deployed escrow ID and observed version, confirmed testnet hashes, actual funding state and captured role bindings. |
| **8. Trustless Work approval and rejection** | Run milestone completion and approval. Exercise the scoped wrong-role case through the actual contract interface. | Confirmed positive steps, observed negative phase and code, and unchanged release flag/balances for the rejected attempt. |
| **9. Trustless Work release and rerun** | Exercise the authorized release and use a fresh engagement ID for the next run. | Confirmed release, observed fees/rounding, exact net recipient delta, and proof that the saved collection can rerun. |
| **10. Clean-checkout release rehearsal** | Builder Slice E. Run both confirmed collections from the shipped entry points. | Verified commands, evidence from a clean checkout, limitations and reproducible setup instructions for the final release decision. |

The individual Reflector checkpoints become one saved Reflector collection in the product. The public escrow checkpoints become one saved Trustless Work collection. For reproducibility, each checkpoint should stand on a previously confirmed implementation or a documented fresh fixture. Setup a later step depends on can be replayed as part of the current test.

### Checkpoint report

For each checkpoint provide the following in the validation log or a linked saved report.

1. **Run identity** with command or UI path, code revision or diff, fixture/artifact hashes, SDK/backend versions and effective protocol.
2. **Inputs and source** with workspace/runtime ID, network, actor labels/public addresses, clock context, and any live or captured data used.
3. **Observed evidence** with each expected and actual outcome, hashes or receipt scope where applicable, and selected state reads. A mock may exercise test logic and carries no qualification evidence.
4. **Disposition** with pass, fail or blocked, remaining limitations, and the decision needed to advance. The next implementation checkpoint begins after explicit project-owner confirmation.

A failed or blocked checkpoint remains visible. If outside access fails, keep already-confirmed parts usable and identify the exact prerequisite. Any backend or scope substitution gets its own evidence and confirmation. A public-testnet demonstration remains a public-testnet run even if the private path is blocked.

## 7. Security, reliability and release behavior

| Area | Product requirement |
| --- | --- |
| **Network destination** | Configure approved public testnet targets on the server. Route private writes by runtime identity. Verify network identity before signing and submission. A private failure cannot reach public submission. Deny privileged Fork RPC from browser and public traffic. |
| **Runtime isolation** | Use an unprivileged private worker with run-scoped state, process/CPU/memory/time limits and controlled outbound read-only routes. Tear down on expiry, cancellation and failure. Keep the first release local/self-hosted and single-user. |
| **Untrusted inputs** | Validate artifact format and metadata, cap upload and RPC response sizes, generate file paths on the server, and use an allowed operation registry. Apply URL and request restrictions to prevent SSRF and target substitution. Validate with real containment probes before arbitrary WASM uploads are enabled. |
| **Keys and identities** | Use dedicated test actors and signing contexts. Keep signing material, API keys and private endpoints outside shared or exported data. Secrets are server-side or held by the chosen wallet. Redact logs and bounded raw evidence. |
| **Submission integrity** | Verify operation, role and destination before signing. Serialize writes per private worker and testnet source account. Persist submitted transaction hashes and reconcile unknown outcomes. Show what remains committed after failures or pending results. |
| **Data integrity** | Use safe bound queries and migrations. Keep run snapshots and receipts immutable. Preserve exact values and artifact hashes. A worker recovery operation leaves historical records intact. |
| **Recovery** | Failed startup or reset reports a clear reason. Upstream read failures are surfaced with phase and provenance. A testnet reset or contract upgrade triggers revalidation of addresses and readiness. Fresh private reruns reconstruct setup from fixture steps. |
| **Performance** | Measure clean startup, deployment, first useful result and rerun during rehearsal. Start with the configurable worker limits in the builder specification. Adjust from measured results and report the active limits. |
| **Accessibility and clarity** | Show operation mode and status using text, keep keyboard access for key controls and error navigation, and use explicit labels for amount units and environment identity. |

### Acceptance suite

- **Deterministic tests** cover SCVal parsing, signedness and integer bounds, fixed-point calculations, schema validation, output references, capability rejection, assertion evaluation, matches by error phase, and run serialization.
- **Private backend tests** run real WASM and cover incompatible artifacts, simulation non-mutation, state carryover, fresh reset, cleanup on failure, absence of private deployment on the public network, and routing rejects for public writes. Verify a worker cannot bypass the read relay.
- **Integration tests** validate the Reflector reference, local consumer outcome and saved replay. The public escrow suite is a separately configured testnet run using dedicated accounts. Keep public writes out of the default automated test command.
- **Product tests** verify normal UI/CLI actions, saved configuration across restart, exact historical inputs, capability messages, usable read/error reporting, and no signing secret in workspace exports or logs.
- **Release evidence** includes clean-checkout commands, lockfiles, backend/fixture build notes, demo reports with actual receipts, upstream attribution and documented capability limits. The public repository and submission package point to a working product run.

## 8. Dependencies and release decisions

| Dependency or risk | Handling |
| --- | --- |
| Fork protocol ceiling | Start with verified compatible WASM and surface capability mismatch. Qualify Quickstart separately if necessary. Preserve adapter boundaries for a backend change. |
| Public RPC and feed availability | Use timeouts and visible errors. Allow explicit replay of captured genuine observations. Keep startup dependency separate from quote availability. |
| Testnet API access and role funding | Resolve the project API key, test assets and signing prerequisites before the escrow checkpoint. Maintain the private work independently. |
| Upstream API or deployment drift | Pin observed deployment/code metadata along with package version. Require new validation when a configured ABI, hash or role contract changes. |
| Resource metering and receipt differences | Compare only fields the selected backend actually supplies. Use explicit reads for state assertions and label estimates with backend context. |
| Product scope | Keep the two collections separate on the same workflow engine. Build optional ecosystem integrations only after both runs are reliable. |

For the hackathon, the technical measure of readiness is both collections passing the shipped-path rehearsal. External developer interviews and adoption research can follow the submission. Future product evaluation may track time to first useful run, ability to diagnose an actual failure from a report, and repeat use on a developer's own WASM. These metrics guide polish and prioritization.

## 9. Full product after P0

Treat this as the prepared design backlog. Each capability takes a real representative scenario and a confirmation checkpoint of its own.

| Capability | Product behavior | Release evidence |
| --- | --- | --- |
| **Portable scenarios and run comparison** | Export/import versioned, credential-free definitions and fixture references. Provide validation and clear version mismatch errors. Compare inputs, outputs, state reads, and assertions across compatible runs. | A second checkout imports the same scenario and qualifies it. The inspector distinguishes an outcome change from changed backend, code, inputs or provenance. |
| **Multiple workspaces and richer presets** | Keep artifacts, role bindings, environment presets, installed packages and run history scoped per workspace. | Workspace changes do not affect another workspace's resources, metadata or runtime. Copying a template has clear ownership and secret handling. |
| **Verified private signing** | Expose a qualified local network/backend for signature and Soroban auth tests, with explicit actors and an authorization mode label. | Equivalent valid and rejected cases run against a pinned reference environment. The private path accepts newer artifacts within its documented compatibility range. |
| **Connected forks and captured replay** | Import selected deployed code and the needed dependencies from an approved public read source into private state. Record source and observed ledger information where available. Offer capture and replay for scoped state. | Compatible imports execute. Live read provenance is visible. A captured replay succeeds with upstream reads disabled and reports an uncaptured dependency explicitly. |
| **Checkpoints and branches** | Save a supported private state checkpoint and create independently writable branches. Record backend version, clock, ledger context, inputs and state scope. | Restore reproduces the claimed state and clock. Branch writes and runtime state stay isolated. Corrupt, incomplete or incompatible checkpoints fail predictably. |
| **Historical replay and state lifecycle** | Offer an “as of ledger” option only with a consistent historical source and protocol-aware semantics. Treat TTL, archival, restoration and event replay as individually qualified features. | Compare known historical transactions and documented archival/restore cases against an appropriate reference backend or historical source. Each feature advertises its tested scope. |
| **Advanced sandbox and diagnostics** | Add narrowly scoped storage/balance/code overrides, time or ledger controls, upgrade and migration scenarios, supported traces, resource comparisons and stress runs. | Verify before/after state, authorization or lifecycle semantics where relevant, and resource evidence for each demonstrated operation. |
| **Automation and external interfaces** | Stabilize the scenario format and expose CLI/CI tools, then an SDK, API or MCP entry points as justified. Run through the same adapters and assertions. | A repeatable CI job consumes the same scenario as the UI, applies only permitted actions, and returns reliable exit status and evidence without leaking secrets. |
| **Package publishing and collaboration** | Support versioned protocol packages and shareable examples. Add workspace access controls, audit history and compatible upgrades. | Verify provenance, capability declarations, permission boundaries, version migration and repeatability of a published scenario. |
| **Hosted/private teams** | Add authenticated team workspaces, quotas, separate worker/state/credentials, retention and safe teardown. Support hosted execution only on qualified deployment infrastructure. | Pass tenant isolation, egress, abuse limits, cleanup, backup/restore and access-control checks. |

Prefer upstream contributions for reproducible builds, structured diagnostics and narrowly evidenced compatibility fixes. Keep the app free and open-source through this roadmap. Revisit commercialization separately if adoption warrants it.

## 10. Handoff

Review the [Stage 2 validation report](stage-2-validation.md) and replay the private transfer scenario. Preserve Stage 1 automatic and manual tests and the Stage 2 playground for the planned Stage 3 Reflector integration.
