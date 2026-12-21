# SoroBox · Full implementation prompt for DeepSeek

You are the implementation engineer in `r0bops/SoroBox`. Work directly in this checkout. Execute **all five phases in order**, including the worker, persistence, CLI, UI, desktop, tests, documentation and release tooling. Start with a short repository audit, then implement. Continue beyond the plan, the first successful test and the first phase. Preserve existing user work. Leave all changes local for review. Do not commit, push, publish, tag, send transactions to a public network or use production signing credentials without separate explicit authorization for that action.

## Outcome

A developer can capture a deployed Soroban contract and its dependencies, reproduce a failure offline, change a single condition on a branch, inspect why behavior changed and give another developer a portable reproduction. Both developers can test the required signers and wallet policies, use the same engine from the UI or CI, and run it from an installed Linux or Windows application. Reflector and Trustless Work demonstrate those workflows with verifiable provenance. Every capability shown in the UI has corresponding backend enforcement and test evidence.

## Order and dependencies

| Order | Work | Deliverable that unlocks the next work |
| --- | --- | --- |
| 0 | Audit and baseline | Reproducible baseline, capability matrix and test isolation |
| 1 | Stage 5, remaining Stage 3 reproducibility and debugging | Capture → offline replay → persistent checkpoint → branch → change → compare |
| 2 | Stage 4 authorization and remaining wallet fixtures | Verified transaction, invocation and wallet policies on qualified profiles |
| 3 | Linux and Windows desktop beta | Installable builds, isolated profiles, diagnostics and lifecycle tests |
| 4 | Ecosystem integrations | Versioned collections, live Reflector capture and gated Trustless Work testnet lifecycle |
| 5 | Release hardening and distribution | Cross-platform evidence, signed update tooling, rollback and documented release gates |

These numbers describe execution order. Keep existing stage numbers, URLs, file formats and historical validation reports meaningful. Resolve dependencies within each phase in the numbered order below. If hardware, a provider, credentials or authorization are missing, record the exact gate that remains open, build and test everything independent of it and continue through phase 5. Return to outstanding gates when prerequisites become available. Never manufacture a passing result.

### Working agreement

- Read applicable `AGENTS.md` files, `README.md`, `docs/sandbox-roadmap.md`, `docs/developer-workflow.md`, `docs/security-review.md`, `docs/desktop.md`, `docs/builder-spec.md` sections 6–8, `docs/stage-3/README.md`, `docs/stage-3/ACCEPTANCE.md`, `docs/stage-3/validation.md` and `ops/fork30/README.md`. Check `docs/product-spec.md` for UX intent. Historical prompts and spike notes are background. Resolve discrepancies against the current implementation and actual experiments. Document decisions.
- Use the repo's TypeScript, framework-free DOM, CSS variables, Node SQLite, Stellar SDK, Rust/Soroban contracts, Electron and Playwright patterns. Extend existing services and versioned file formats. Share validation and execution between CLI, API, browser and desktop. Keep the existing lightweight browser experience. Avoid a framework rewrite or new service dependency for local use.
- Work in small reviewable slices. Write a failing regression test or reproducible acceptance probe, implement the behavior, run focused checks, then exercise the actual integration. Include loading, empty, disabled, partial, retry, cancellation and error states. Make important actions keyboard accessible, label controls and preserve focus. Give errors a cause and a next action.
- Keep a durable `docs/implementation-status.md` with one row per numbered item below. Record status, changed paths, commands, results, evidence location, blockers and next action. Use `pending`, `in progress`, `verified`, `partial` or `blocked`. Update it after each slice. On context restart, reread this prompt, the status file, current git diff and test results. Resume the first unfinished dependency. Keep generated private data and large machine reports outside version control.
- Use temporary data roots, isolated projects, scratch profiles and owned Docker resources for every test. Inventory existing containers, networks and running services before starting. Leave the user's databases, projects, browser profile and workers untouched. Never run global Docker prune, blanket cleanup, a destructive reset or an unreviewed migration on user data. Preserve unrelated edits. Use a separate checkout for clean-build experiments where needed.
- Protect loopback binding, Host/Origin and request-token checks, project/session ownership, revision checks, bounded uploads, SQLite integrity, worker quotas, timeout and disposal paths. Preserve isolation between `/demo`, `/sandbox` and desktop profiles. Ordinary startup must leave new workspaces empty. Keep local browser Files and calculations distinct from backend artifacts and real runs.
- Keep private workers isolated, without published RPC ports. Allow only validated read methods and fixed destinations through the existing relay. Keep privileged worker operations behind typed, scoped backend commands. Never expose a raw RPC proxy, Docker socket, shell, arbitrary URL fetcher or arbitrary filesystem path to a renderer or imported file. Keep network writes out of all private services and automated default tests.
- Use exact SCVal/XDR encodings and bounded integer arithmetic. Store large integers as canonical decimal strings across JSON boundaries. Preserve the difference between successful `false`, void, expected contract rejection, admission failure, transport error and unsupported capability. Bound all untrusted nested data and diagnostic output. Never store secrets, raw credentials or reusable signed payloads in projects, exported fixtures, logs, screenshots, status files or CI artifacts.

## 0. Establish the baseline

### 0.1 Inspect and reproduce

Inspect `git status --short --branch`, HEAD, scripts, lockfiles, worker pins, available tools and Docker. Record platform and versions. Verify actual behavior before replacing anything. The reference checkout is `46d29cb`. At that revision Stage 1 uses its original Protocol 25 path. Playground uses the patched Protocol 30 Fork. Seven presets, signed source calls, live testnet imports, storage changes, in-memory snapshots, relative ledger advances, scenario JSON, headless replay, resource deletion and a development Electron shell already exist. Preserve them.

Reference evidence from the December 19 validation reports 27 eligible WASMs, 275 ordinary signatures, 404 passes, 39 expected rejections and 3 blocked checks. Recompute on the current checkout. Keep upstream fixture digests and acceptance rules intact. Investigate differences. Record `01c` Fibonacci, `07d` OpenZeppelin multisig and `07e` wallet callback individually. An unresolved required check must keep the relevant gate nonzero.

### 0.2 Define capabilities before UI

Trace `src/core/protocol-profiles.ts`, `src/core/lab*.ts`, `src/core/playground-*.ts`, `src/core/local-api.ts`, `src/backends/fork/`, `src/cli/`, `web/lab*.ts` and `web/workspace.ts`. Build a versioned capability matrix using the selected backend's actual handshake. Include host protocol, state modes, data availability, TTL semantics, tracing, auth modes, admission coverage and snapshot compatibility. Check on the server before execution and expose reasons to UI and CLI. Reject incompatible saved runs before mutation. Treat unknown features as unavailable.

Keep Fork changes reproducible through `ops/fork.pin`, `ops/fork30/worker.patch`, `ops/fork30/Cargo.lock`, `ops/fork30/SHA256SUMS` and `ops/setup-playground.sh`. Build from a clean pinned source archive. Regenerate checksums when inputs change. A local cache edit alone is never a deliverable. Preserve the separate Stage 1 build and explain dependency or pin changes.

## 1. Reproducible environments, state control and debugging

Start with `src/core/testnet-import.ts`, `src/core/public-rpc.ts`, `src/backends/fork/{host-reads,relay-server,private-sandbox,worker}.ts`, `src/core/{lab,lab-worker,lab-types,lab-store,lab-debug,storage-diff,project-file,projects}.ts` and `src/cli/run.ts`. Extend the existing environment, scenario and inspector surfaces in `web/`.

### 1.1 Separate state modes and define a portable fixture

Define and document a versioned manifest and an example. Distinguish live lazy reads, captured observations, verified historical state, a private overlay, a restorable checkpoint and a saved run report. Show the active mode and origin beside the selected environment. A report is evidence of past execution. Restoration requires the complete state needed by the selected backend.

Include a schema version, network identity, source ledger range and capture times, protocol and backend build identity, initial private clock and sequence, network configuration, contract IDs and code digests, artifacts, observations, explicit absent keys, TTL metadata, account and actor references, setup operations, deployment inputs, scenario, overrides and parent lineage. Record which values are original, derived or synthetic. Define canonical ordering, content hashes, size/count limits, compatibility rules and migrations. Keep existing scenario and project imports working. Never silently reinterpret a legacy scenario as an offline fixture.

### 1.2 Capture real dependencies automatically

1. Resolve and validate the requested testnet contract instance and WASM. Check network identity, instance-to-code binding, code digest and supported protocol. Keep existing import checks.
2. Discover referenced code and contract dependencies from typed entries, simulation footprints, nested invocations and actual worker reads during the selected scenario. Track why each key was required. Bound depth, fan-out, bytes, elapsed time and retries. Detect cycles and deduplicate. Show required, captured, absent, conflicting and unresolved dependencies separately.
3. Instrument every upstream read path, including worker bootstrap, ledger metadata, accounts, network settings, fees and other runtime inputs. Record validated request identities and responses with ledger provenance. Preserve authoritative missing keys separately from deletion tombstones, expiry, RPC failure and unavailable history. Never turn a timeout or malformed response into an empty value.
4. Freeze inputs for the selected execution. Detect contradictory observations and ledger drift. Expose a range for mixed-ledger captures. Claim a coherent point in time only with evidence covering all reads. Dynamic dependencies are covered for exercised branches. Offer a deliberate recapture for a new path, producing a new fixture with lineage.
5. Test transitive calls, cyclic references, missing keys, changed code, inconsistent reads, unavailable endpoints, cancellation and exhausted limits. Show the dependency graph and capture completeness before export.

### 1.3 Replay without upstream access

Add capture, validate, inspect and offline replay flows to the workspace and CLI. Extend `sorobox run <file> --check` and support an explicit `--offline` replay path. Use the same resolver for CLI, desktop and web. Document exact commands with working example files. Keep stdout machine-readable and diagnostics on stderr. Include structured failure codes, step, affected key or method and remediation.

Start a fresh worker with only the fixture and local runtime dependencies. Prevent all public reads, DNS fallback and background probes in offline mode, including startup. Resolve uncached private reads against the frozen fixture. Fail closed on an uncaptured dependency and explain how to extend capture. Validate manifest, build compatibility, entry bytes and hashes before allocating or mutating runtime state. Recheck all data even when hashes match.

Control ledger time, randomness, address derivation, deployment salts, transaction inputs and ordering wherever supported. Define a comparison contract for deterministic outputs, writes, events, assertions and clock. List genuinely volatile fields such as elapsed wall time separately. Preserve actor identity requirements. A signed replay needing unavailable keys must explain the limitation and offer deliberate rebinding into a separately identified run. Never silently downgrade auth or present a rebound run as identical.

**Gate** — Capture a real multi-contract path. Stop the original workers. Import on a second empty profile and run twice with external networking denied after dependencies are provisioned. Prove zero upstream attempts using transport counters and network isolation. Compare the agreed outputs. Remove a required observation from a structurally valid fixture and verify a precise offline miss. Also test actual absence, corrupt bytes, unsupported versions and replay after restart.

### 1.4 Persistent snapshots and independent branches

Extend the private `soroboxState` implementation and the SQLite store. Persist complete, bounded state at a stable step boundary, including cached entries, absent keys, tombstones, TTLs, overlay, clock, receipts, deployments, bindings, execution cursor, relevant auth state and capture reference. Keep transient saves fast. Separate durable checkpoints from memory-only handles. Capture an immutable parent and create independent children. Make the UI show parent, fork point, creation time, size, compatibility, mode and whether uncached reads can still reach a live source.

Serialize changes per run. Reject stale revisions and in-flight mutation races. Make creation, restore and delete atomic or recoverable on interruption. Revalidate ownership, schema, backend identity and resources before restore. Restore into a fresh worker and switch only on success. Invalidate old previews and pending call handles. Prevent deletion of referenced data or offer an explicit safe copy. Enforce quotas and garbage-collect only unreferenced owned blobs. Keep prior reports immutable.

Implement portable export/import of an environment and its dependencies with a preview, safe copy into a new project, collision handling, rollback on failure and documented retention. Reuse existing file parsers and limits where appropriate. Validate archive paths, expansion limits, nested values and duplicate identifiers. Do not use arbitrary native object deserialization. Explain what remains local, especially browser-only files and signing keys.

**Gate** — Save at balance 80, branch to 95, restart the entire backend and restore 80. Make a different change in a second branch. Verify storage, deletion, sequence, timestamp, receipts, aliases, step bindings and histories on both branches. Export to a second profile and repeat. Exercise wrong-project access, crash recovery, quota exhaustion, corrupt data, concurrent restore and unavailable signers.

### 1.5 Historical ledger selection

Add a provider interface with explicit network, ledger range, consistency, archival coverage and size limits. Verify current upstream documentation and actual responses before choosing a historical source. Implement a working local provider for validated historical datasets and a connected provider when a verified source is available. Require provenance for header, ledger identity, network, protocol, settings and every required entry at the selected ledger. Validate integrity and continuity according to the source's guarantees. Label the level of verification accurately.

Offer ledger selection, availability preflight, progress, cancellation and history-specific errors. Reject unavailable, future, incomplete and inconsistent ranges. Never substitute current lazy reads or simply edit the private ledger number. Verify a known changed key at two ledger heights, replay both offline and reject mixed-height inputs. If a live source cannot be qualified, keep connected history disabled and document the exact provider requirement, with the local historical tests still runnable.

### 1.6 Clock, TTL, archival and restoration

Preserve existing replayable `fork_closeLedgers` advances. Expose relative sequence and time changes, and guarded forward targets where supported. Validate bounds, monotonicity, overflow and backend constraints. Report requested and actual values, invalidate stale previews, and prove what WASM observes. Rewind through a checkpoint or a new branch.

Implement expiration using the qualified host's ledger rules and network settings. Exercise temporary data, persistent data, contract code and instances including linked TTL keys. Distinguish expired temporary data, archived persistent data, unavailable data and genuinely absent keys. Implement supported extension and restoration operations with simulation, footprint, costs and final state evidence. Derive behavior for the pinned protocol from authoritative implementation and comparison tests. Expose approximations separately and disable unsupported fidelity claims.

**Gate** — Use a small pinned test contract to verify a timelock before, at and after its boundary. Check a key at the last live ledger and immediately afterward, TTL extension, persistent restoration, temporary expiration, archived code or instance, simulation non-mutation and rollback through a durable checkpoint. Repeat offline and compare with a reference host where available.

### 1.7 Private state overrides

Provide typed local-only edits for contract storage, native XLM balances and supported token balances. Display the target, type, durability, units, old value, proposed value, TTL and expected revision. Require an explicit apply action and retain provenance. For SEP-41 use verified token-specific setup operations or a supported fixture adapter. Distinguish native accounts, SAC trustlines and arbitrary token storage. Never infer a universal balance key. Reject unsupported layouts before changing state.

Create a restore point or a separate branch before applying. Enforce project scope, schema, type, address, amount, precision, reserve and ledger constraints server-side. Record changes as ordered replayable operations including deletion. Keep source captures immutable and overrides visible in diffs and exports. Test stale previews, negative and overflow amounts, wrong contracts, unsafe keys, concurrent edits, reset, branch isolation and no upstream writes.

### 1.8 Debugger, comparisons and Fibonacci

Extend existing events, raw/decoded XDR, auth and storage views. Correlate nested calls by trace identifiers and execution order when the host supplies them. Display caller, contract, function, typed arguments, return, failure location, rollback, event topics, diagnostic logs, authorization requests, footprint, key changes and TTL changes. Distinguish observed calls from requested auth trees. Show unavailable trace data honestly. Carry bounded evidence through persistence, CLI and export. Provide a readable summary with expandable details and truncation markers.

Add baseline versus branch comparison by stable step and binding, including input, actor, clock, contract digest, output, assertions, state and resource deltas. Separate estimates from measured counters and fees. Show CPU, memory, read/write volume and limits only when available. Provide a concrete explanation for budget exhaustion.

Reproduce `01c` using the original WASM and its real `main()` with zero arguments under ordinary limits. Diagnose excessive cost or a worker defect. Correct defects with regression coverage. If normal execution still exhausts budget, retain the actual failure and blocked status. Never fake a return, replace the fixture or raise default limits to pass. Any experimental budget profile must be isolated, explicitly labeled and excluded from standard acceptance results.

**Phase 1 exit** — Demonstrate one captured case independently replayed on two clean profiles, a durable branch with one controlled change and a report explaining its effect. Include a negative offline-miss test and documented support boundaries for historical data and TTL.

## 2. Signed private execution and wallet compatibility

Start with `src/core/{lab-values,lab-worker,lab-types,protocol-profiles}.ts`, `src/backends/fork/private-sandbox.ts`, `ops/fork30/worker.patch`, `ops/fixtures-execution.mjs`, `web/lab-editor.ts` and `web/typed-editor.ts`. Reuse the real fixture corpus and existing expected-failure matching.

### 2.1 Separate the authorization layers

Keep trusted-local and signed-source behavior compatible. Give each profile a plain-language description of what is actually checked. Model transaction envelope signatures, account signer weights and thresholds, operation source, Soroban address credentials, contract invocation trees and custom wallet authorization independently. Add an inspectable signing plan before application. Show required roles, supplied public identities, missing evidence, validity windows and rejection phase. An expected role error, a bad envelope and a failed wallet callback must be distinguishable in saved scenarios.

Keep test identities backend-managed and scoped to a session or explicit private test keystore. Use established SDK and host APIs for signing and verification. Never reuse production identities. Ensure private signed transactions cannot be relayed publicly. Prefer a distinct private network identity for newly introduced profiles where the host allows it. Bind each request to the exact selected network and operation. Test cleanup, restart, rebind and export behavior.

### 2.2 Qualify a parallel standalone backend

Evaluate a pinned Stellar Quickstart standalone image by immutable digest in a disposable isolated network. Record image provenance, supported host protocol, readiness, startup time, memory, transaction finality, ledger controls and teardown. Implement a backend adapter with typed capabilities, start, fund, deploy, simulate, apply, inspect and dispose operations. Keep Fork available. No shared network state, default public connections or published administrative endpoints.

Run the same small contracts and eligible newer fixtures on both backends. Compare return values, rejections, state, events and receipts. Explain differences in admission and fees. Require independent workers, bounded startup, crash cleanup and proof that signatures are enforced before making the profile selectable. If the image cannot meet a requirement, record the failure, keep that capability disabled and implement supported work on the other validated profile. Do not claim chain-equivalent admission from a subset of host checks.

### 2.3 Implement multiple signers and transaction admission

Allow a user to configure independent test signers, weights, thresholds and permissions, select multiple signers per step and deliberately omit or misassign one. Apply the verified account rules of the selected profile. Check network, signed payload, source, sequence, fees, operation source, transaction bounds, duplicate signers and supported permissions. Reject unsupported envelope types and source overrides early. Use actual admission outcomes on the qualified backend. Compare accepted and rejected state including sequence and fee consequences when applicable.

Implement exact Soroban authorization trees, address credentials, nonce handling, signature expiry, nested invocations and replay prevention using supported host interfaces. Separate discovery/simulation from enforcing invocation. Invalidate signatures on changes to the transaction or relevant state. Test correct combination, insufficient weight, wrong network, wrong actor, duplicate evidence, altered invocation, expired credentials, stale sequence and nonce reuse. Capture stable stage and error codes. Show any consumed fees or sequence separately from rolled-back contract writes.

### 2.4 Finish the two wallet fixtures

- **07d** — Read the pinned OpenZeppelin smart account ABI, nested signer types and policy rules. Exercise a real delegated authorization path and a rule requiring multiple signers. Prove an allowed spend and an insufficient-signature rejection for the same configured operation from equivalent starting state. Verify the wallet and recipient balances, signer context and policy outcome. Keep Protocol 25 rejection coverage.
- **07e** — Inspect the actual demo wallet credential scheme and required host context. Validate the 65-byte public key and credential data. Trigger `__check_auth` via a real protected operation using valid and invalid test credentials. Verify successful transfer and unchanged balances on rejection. Do not present the reserved callback as an ordinary callable entrypoint. Keep inspection of its context types separate from ordinary ABI counts.
- Retain signed transfer, upgrade, migration, identity, administrator, supply, manager and migrator tests for `04a` and `07a–07c`. Update the compatibility runner, scenario editor, saved steps, CLI reports and current validation evidence. Use real wallet credentials to close the blocked cases. Deployment alone cannot close them.

**Phase 2 exit** — Run focused signed and wallet tests and the full 27-fixture matrix. Report every required pass, expected rejection, blocked case and unexpected failure by backend and protocol. Retain strict nonzero behavior for unresolved required checks.

## 3. Desktop beta for Linux and Windows

Work in `desktop/{main.cjs,backend.cjs,server.mjs,smoke.mjs,backend.test.mjs,package.json}` and the separate desktop lockfile. Reuse the production web build and existing loopback API. Keep the browser and CLI independently usable.

### 3.1 First run and diagnostics

Build a first-run readiness screen and Settings diagnostics. Detect OS, architecture, supported Node backend, Stellar CLI, worker builds, Docker access, disk, app/backend version agreement, port conflicts, loaded profiles and offline availability. Distinguish optional developer build tools from dependencies required by the installed app. Offer retry, copyable repair instructions, a redacted support report and an offline workspace when workers are unavailable. No silent system changes or elevated install commands. Explicitly verify downloaded runtime versions and digests before use.

### 3.2 Stable storage, backup and lifecycle

Use documented per-user profile directories. Preserve origin-dependent IndexedDB and local preferences or migrate them explicitly. Handle desktop/backend upgrades with schema checks, consistent SQLite backups, migration recovery, retention and a tested restore. Make project import/export work through restricted native dialogs and the existing validators. Clearly separate browser files from server state, especially across Windows and WSL. Avoid silently copying user profiles.

Enforce a single writer per profile. Cover second launch, backend failure, startup timeout, app close, last-window close, restart and interrupted shutdown. Wait for owned workers and relays to stop, release locks and recover interrupted runs. Preserve other sessions. Keep sandboxing, context isolation, renderer Node restrictions, per-launch API authentication, navigation controls and strict IPC sender validation. Verify no tokens in URLs, launch arguments or support logs.

### 3.3 Linux package

Provide reproducible commands for a Linux AppImage or documented native package with icons, application entry, production renderer, backend assets and verified dependency handling. Test outside the source tree with a clean user profile. Cover unavailable Docker, offline launch after provisioning, private worker, signed scenario, durable checkpoint, export, relaunch, import, upgrade, uninstall and retained user data. Document architecture and supported distributions based on evidence.

### 3.4 Windows package and WSL2 onboarding

Package native Windows Electron with an installer. Keep the Linux backend in WSL2. Discover distributions, select a distro, verify WSL2 and Docker Linux integration, validate a matching Linux backend and provide an explicit setup/repair flow. Support the existing `SOROBOX_WSL_DISTRO`, `SOROBOX_WSL_ROOT` and `SOROBOX_WSL_NODE` overrides. Use argument arrays for `wsl.exe`. Cover spaces, Unicode, invalid paths, distro selection, network forwarding and existing-port failure. Keep platform-specific dependencies and data separate.

Test the installed application on real Windows with WSL2, including shutdown, reinstallation and importing a Linux-exported reproduction. Provide a native test script and evidence checklist when the current environment lacks Windows. Record Windows launch-argument unit tests and actual Windows execution as separate results.

**Phase 3 exit** — Produce installable local artifacts, version metadata, checksums, an installation guide and a verified platform matrix. Disclose unsigned development builds. Keep release signing and distribution in phase 5.

## 4. Real ecosystem integrations

Use `docs/builder-spec.md` sections 6 and 7, `contracts/reflector-btc-usd.json`, `contracts/{oracle,consumer,escrow}`, `web/{presets,demo-presets,demo,workspace,lab}.ts` and existing runner and project APIs. Keep recorded demos viewable without Docker. Do not seed demo data into personal projects or conflate local fixture results with public network activity.

### 4.1 Installable collections

Implement a versioned, declarative collection format for Reflector and Trustless Work. Include identity, version, attribution, pinned artifacts and ABI, supported environments, typed variables, actors, dependencies, scenarios, assertions and allowlisted operation identifiers. Resolve executable handlers in trusted application code. Reject unknown operations or network changes. A project or collection import must never start a worker or send a transaction automatically.

Implement list, inspect, install, configure, copy, update and remove in the Integrations view and scoped backend APIs. Install a pinned editable copy. Repeated installation must preserve edits. Show version differences and require an explicit choice before replacing edited content. Retain dependencies for old runs. Test clean install, repeat install, migration, missing dependency, invalid manifest, unsupported backend, project isolation, export/reimport and removal with dependent records.

### 4.2 Reflector live capture and reproducible stress test

1. Add an explicit read-only **Capture testnet quote** action alongside **Use saved capture**. Reverify the approved testnet source in the builder spec, network, code digest, ABI, `base()`, `decimals()` and `lastprice(Other(BTC))`. Check BTC/USD and the pinned 14 decimals. Reject a changed source until qualified. Preserve network, address, digest, simulation ledger, protocol, typed result, original XDR, observed time and source timestamp.
2. Use a 900-second default freshness limit for live capture. Reject missing, malformed, nonpositive, stale, future or incorrectly scaled observations. On failure explain why and offer the dated saved capture explicitly. Preserve the reference JSON. Store new observations as immutable records.
3. Use the existing real local oracle and consumer WASMs on a fresh private worker. Verify missing quote returns false. Compute captured age from original timestamps and rebase on the observed worker clock with checked arithmetic. Keep source time, capture time and synthetic time visible. Check the effective clock inside WASM.
4. Compute prices as positive integers using `BigInt`. Default threshold is `price * 9000 / 10000`. Shock is `price * 7000 / 10000`. Use the same fresh timestamp for the shock. Restore the original price for the stale case at `workerTime - maxAge - 1`. Validate integer ranges. Assert baseline true, shock false, stale false. Add exact-boundary, future and missing tests.
5. Save an edited threshold of 6500 bps. Rerun on a fresh worker and assert true, true, false. Verify prior evidence is unchanged, a second worker is isolated and the frozen run replays with upstream disabled. Label synthetic conditions visibly. Exercise the live read separately from deterministic CI.

### 4.3 Trustless Work private regression and public preparation

Keep `trustless-work-escrow` as the local single-release fixture. Verify the deployed token, funding, locked amount, unauthorized early-release simulation by Freelancer, unchanged escrow, Client approval and ReleaseSigner payout. For the existing 1,000 USDC and 250 bps example, assert Freelancer 975, Platform 25 and escrow 0 USDC using exact base units. Label each account and show the difference between a role check and wallet verification.

Build a **separate, disabled-by-default testnet integration**. Check the current official API specification, testnet contract ABI, signer workflow, supported network, token and decimals before binding operations. Treat endpoint examples and historical error codes in the builder spec as candidates requiring verification. Keep configured destinations restricted to the approved Trustless Work development API and Stellar testnet RPC. Prevent redirects to other origins. Protect API credentials on the backend. Require dedicated test identities, trustlines, fee reserves and test balances. Never request seed phrases in chat or embed them in the UI or repository.

Implement a narrow submission service outside the private relay. Validate the network context, source, operations, contract, arguments, amount, fee limits, destination, role, deadlines and all required authorization entries against independently constructed intent before signing. Reject extra operations, unexpected authorization or changed payload. Show a review screen with the exact intended public action and require explicit user approval. Signing and submission stay off during this implementation unless separately authorized. No mainnet path.

### 4.4 Testnet lifecycle and evidence

Implement these steps as resumable operations with real response parsing and typed assertions.

1. Deploy a single-release escrow with a fresh engagement ID. Capture the confirmed contract address, digest and ABI.
2. Fund using the verified funder. Read and assert what the escrow actually received.
3. Mark one milestone complete as the provider. Read the observed status.
4. Approve as the approver. Record escrow, receiver and relevant fee balances.
5. Simulate the incorrect release role against the actual contract. Match the verified phase and contract error. Assert release flag and balances unchanged. Keep HTTP rejection separate from on-chain contract evidence.
6. Release as the designated signer. Verify terminal receipt, released flag, recipient and fee deltas using the actual fee schedule and rounding. Save real hashes and network-specific explorer links. Do not assume the local fixture's payout amounts.

Serialize submissions per source account. Persist the intended hash and attempt state before sending. Reconcile ambiguous submissions by hash on restart. Leave unresolved cases pending and prevent duplicate funding or release. Require fresh review and signing after any change. Preserve old runs on rerun.

Test the adapter offline with sanitized fixtures for successful progression, 401, rate limiting, malformed data, wrong destination, duplicate submission, timeout, interrupted reconciliation and final failure. Add a separately gated testnet smoke command that refuses to write without configuration and explicit operator approval. Keep public execution marked unverified until genuine receipts exist. Explain the exact remaining verification steps when blocked.

**Phase 4 exit** — Install each collection through the application. Provide one reproducible private oracle run, one negative escrow and payout run, and a separate status for the live quote and public escrow lifecycle. Refresh demo evidence only from actual verified executions. Preserve the landing page, demo switcher and personal workspace separation.

## 5. Release hardening and distribution

### 5.1 Reliability, performance and data safety

Measure cold launch, worker readiness, multi-contract capture, restore, replay, large diff rendering, database growth and memory under supported concurrency. Record hardware, sample counts, median and tail latency, fixture sizes and baseline. Establish justified regression thresholds. Fix measured bottlenecks with bounded queues, cancellation, pagination, lazy decoding and storage deduplication where appropriate. Confirm limits at capacity and one above. Repeat start, stop, restore and crash recovery cycles and compare owned Docker inventory before and after.

Exercise upgrades from representative previous SQLite and project versions. Test failed migrations, interrupted writes, insufficient disk, locked databases, corrupt backups, concurrent clients and recovery. Document data locations, retention, opt-in cleanup, backup and restore. Protect private data by default and test redaction of exported diagnostics.

### 5.2 Security regression and CI

Update `docs/security-review.md` with trust boundaries and mitigation evidence. Add defensive tests for loopback access, session and project isolation, stale revisions, unsafe imports, resource limits, untrusted UI text, worker and relay restrictions, desktop IPC, update integrity and testnet opt-in. Ensure secret redaction and shutdown on error. Use controlled local test fixtures.

Extend `.github/workflows/checks.yml` with least-privilege jobs. Keep deterministic unit, build, browser and launcher checks available on pull requests. Separate trusted worker tests, full compatibility, isolated offline replay, native desktop packaging and optional read-only testnet smoke jobs. Do not expose secrets, privileged runners or untrusted WASM execution to unreviewed pull requests. Gate signing and publication behind explicit trusted release approval. Document Windows WSL2 and Linux graphical runner requirements. Report skips with reasons. Capture sanitized reports, logs and failure screenshots.

### 5.3 Release packages, signing, updates and rollback

Build versioned Linux and Windows artifacts reproducibly from a clean checkout. Include checksums, dependency inventory, third-party licenses, release notes, supported backend versions, migration requirements and uninstall instructions. Verify packaging excludes development secrets, test databases, unrelated build caches and personal artifacts.

Implement platform-appropriate code signing and signed update metadata using maintained tooling. Separate beta and stable channels. Verify trusted publisher, version, platform, architecture, digest and compatibility before installation. Reject tampered, unsigned or stale metadata. Offer opt-in updates, offline use, cancellation, safe staging, recovery after interruption and rollback to an authorized compatible version with a validated data backup. Keep renderer control of update sources disabled. Use disposable test trust roots only in isolated tests. Prove production builds reject test signatures. If real signing credentials are unavailable, provide the tested signing pipeline and mark production signing and release blocked. Never publish a build under this prompt.

### 5.4 Documentation and final rehearsal

Update `README.md`, `docs/sandbox-roadmap.md`, `docs/developer-workflow.md`, `docs/desktop.md`, `docs/stage-3/validation.md`, `web/docs-content.ts` and relevant ops documentation. Preserve dated historical evidence. Include quickstarts for a first-time Stellar developer, an experienced contract author and a CI maintainer. Explain state modes, replay guarantees, signing profiles, fees, clock/TTL, wallet limitations, integrations, data recovery, supported platforms and troubleshooting. Add working commands, example files and a capability matrix tied to evidence.

Run a clean-checkout rehearsal and a second-profile handoff. Have one profile capture and export a failing example, then import, replay, branch, repair a single input and compare in another profile without network access. Rehearse an installed desktop upgrade and rollback on each available OS. Record exact unsupported or untested combinations.

## Verification commands and completion contract

Inspect current scripts and prerequisites before running. Use the following reference commands from the repository root. Run focused tests during each slice and the complete applicable matrix at the end. Prepare dependencies while online. Run offline tests after setup. Run worker suites sequentially to avoid competing for ports and capacity. If a command fails, retain its output and exit status, investigate, correct regressions and rerun. Continue independent checks even if a known blocked case returns nonzero.

### Build and ordinary tests

```sh
npm ci
npm run setup
npm run fixtures:compatibility
npm run check
npm run build
npm test
npx playwright install chromium
npx playwright test --workers=2
npm run test:compatibility -- --inspect
```

For Rust contract changes, run the locked contract tests and build the actual WASMs with the pinned toolchain. Compare against the manifest. Investigate any digest drift before changing pins.

```sh
cargo test --locked --manifest-path contracts/Cargo.toml
cargo build --locked --release --target wasm32v1-none --manifest-path contracts/Cargo.toml
```

### Real workers and CLI

The transport override below is for a supported Linux local Docker daemon. Omit it on platforms using the regular Docker relay. Exercise both where available. Keep offline replay separately isolated from either upstream transport.

```sh
npm run smoke:playground
npm run smoke:roadmap
npm run smoke:testnet
SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host npm run test:presets
SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host npx playwright test tests/stage3-live.spec.ts tests/workflow.spec.ts --workers=1
SOROBOX_RELAY_TRANSPORT=host npm run test:compatibility -- --id 01c,04a,07a,07b,07c,07d,07e
SOROBOX_RELAY_TRANSPORT=host npm run test:compatibility -- --concurrency 2
```

Run the CLI on an actual exported file, including `--check`, ordinary replay and the new offline replay. Test valid, expected rejection, unexpected failure, incompatible backend, missing captured input and cleanup failure. Assert exit codes, JSON output, stderr separation, immutable history and cleanup. Add documented runnable scripts for new capture, offline, history, TTL, signing, integration, packaging and update tests. Include their actual names and outcomes in the status file.

### Desktop and visual checks

```sh
npm run desktop:install
node --test desktop/backend.test.mjs
npm run desktop:smoke
```

Exercise installed builds separately. Check `/`, `/demo`, both demo cases, `/docs`, `/sandbox`, saved deep links, unknown routes, project switching, Playground, Integrations, Settings and new flows at 1440×900 and 390×844. Check light and dark themes, keyboard navigation, visible focus, dialogs, contrast, readable tables, wrapping, scrolling and mobile controls. Confirm no unexpected console errors, page errors or failed requests. Assert intentional errors in their own tests. Verify a first launch remains empty, demo actions cannot pollute the personal workspace and prior projects reopen correctly.

### Final response to the maintainer

Provide a concise implementation summary and a table covering **every numbered item** with verified, partial or blocked status. Include changed paths, exact commands, test totals, comparison with baseline, evidence, artifact locations, migrations and rollback instructions. Distinguish mock adapter coverage, real private runs, read-only testnet observations, public receipts and native OS testing. State precisely what requires credentials, hardware or approval. Include the shortest reproducible demo, outstanding failures and suggested reviewable commit groups in dependency order.

Before finishing, check `git diff --check`, `git status --short`, new files, ignored generated outputs and owned worker cleanup. Ensure the status document matches the evidence. Finish all locally achievable work, leave unrelated files untouched and leave the results ready for review.
