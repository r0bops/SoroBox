# SoroBox product specification for daily development

20 December 2026 · Proposed requirements · [Implementation plan](implementation-plan.md) · [DeepSeek instructions](DEEPSEEK.md)

## Product decision

Build a local Stellar and Soroban workspace where a developer can answer **“Can I ship this version of my contract, and what changed?”** A first-time user should reach a successful private simulation in five minutes on a prepared machine. A returning developer should be able to rebuild, replay a suite, explain a regression, and send a reproducible failure to a teammate.

This specification covers twelve milestones. P0 through P3 describe the order of this product iteration. The [original product commitments](../product-spec.md) still govern the hackathon release. Its signed Trustless Work testnet demonstration remains an independent outstanding gate even though broader integration work appears in M11. Prepare that gate early and record its status separately.

The [review log](../implementation-status.md) describes the local tree based on `46d29cb` plus uncommitted work. It supplies starting evidence only. Check what is present before implementation. Use [builder details](../builder-spec.md), [prior engineering requirements](../deepseek-implementation-prompt.md), [worker design](../sandbox-roadmap.md) and [security review](../security-review.md) for technical constraints. This set defines the new delivery order and supersedes older sequencing instructions.

| Priority | Milestones | What the developer can do at the exit |
| --- | --- | --- |
| P0 · Developer loop | M01–M04 | Bring a contract, pin two versions, run a matrix of cases and locate the first meaningful difference. |
| P1 · Simulation fidelity | M05–M07 | Vary initial state and time, test real authorization policies and reproduce an execution at a verified ledger. |
| P2 · Team workflow | M08–M10 | Build locally, enforce a regression policy in CI and reproduce a teammate’s failed run offline. |
| P3 · Ecosystem and distribution | M11–M12 | Install tested protocol collections and use an installable desktop app on Linux and Windows. |

### Reference journeys

1. **First contract.** Open an empty project, choose a bundled example or a WASM, inspect the interface, create roles, simulate a call privately, inspect its result, then save the scenario. Reopen the project without losing the scenario.
2. **Review a change.** Pin a deposit contract as the baseline, build a candidate with a boundary bug, run the same five cases against both, find the changed balance for one case, fix it and rerun only failures. Keep all three reports.
3. **Explain a protocol failure.** Capture a fresh oracle quote, branch the starting state, age one branch and shock another. Confirm the source run stays unchanged. Export the failing branch, import on a clean machine with upstream blocked and explain the difference.
4. **Validate authorization.** Use a qualified private profile with threshold signing. Show that the intended participants succeed and insufficient weight fails at the correct layer. Include a business-rule rejection from the contract for contrast.
5. **Deliver a release.** Run the same suite locally and in CI, review the machine report, test installation and recovery on both platforms, then make an explicit release decision with the outstanding gates visible.

### Workspace experience

Keep one collapsible sidebar. Expanded navigation has icons and text, collapsed icons have accessible names and tooltips. Use a drawer on small screens with focus return, Escape and a visible active route. Avoid links repeated in summary panels.

| Group | Destinations | Main job |
| --- | --- | --- |
| Start | Overview, Playground | Resume work, inspect readiness, explore one call and save it. |
| Project | Contracts, Files, Environments, Actors & variables, Integrations | Manage inputs and dependency versions. |
| Testing | Scenarios, Test suites, Run history | Author steps, run cases, inspect past outcomes. |
| Debugging | Inspector, Snapshots, Comparisons | Follow a failure, branch and compare. |
| Bottom | Documentation, Settings | Find contextual guides, capabilities, storage, cleanup and repair. |

Keep ordinary navigation at `/sandbox` using tab-local history. Add **Copy local link** for an explicit `/sandbox/<section>?project=<id>` entry point with validated resource IDs where applicable. Normalize it back to the clean URL after resolving the project and route. Reload, Back, Forward, new-tab links, old bookmarks and missing resources must work without crossing projects. A link needs the same local profile. Use M10 to transfer data. Unknown paths return the existing 404 experience and HTTP status where the server controls it. Keep `/demo`, `/demo/playground` and Stage 1 exercises separate from personal projects. Documentation lives at `/docs`.

All new screens need loading, empty, unavailable, validation, progress, cancelled, interrupted and recoverable error states where relevant. Give an actionable reason and preserve edits on failure. Support light and dark themes, keyboard-only use, visible focus, non-color status cues, labelled controls, announced progress and 200% zoom. Target WCAG AA contrast. At 390 px stack comparison panes or offer a side selector. Confine horizontal scrolling to labelled code or data views. Keep the existing visual vocabulary and framework-free TypeScript UI.

## Shared product contracts

- **Ownership.** Resolve every resource inside the selected project on the server. Check references recursively on create, run, branch, import, export and delete. Reject cross-project IDs even for identical content. Provide dependency details before deletion, block referenced deletions and allow explicit archival. Never clear a project as a migration strategy.
- **Persistence.** Keep browser Files, local calculations and references distinct from server SQLite, registered artifacts, scenarios and evidence. Explain this in context. Provide a direct Files → Use as contract path with validation and digest deduplication. Desktop grants and signer secrets stay outside portable records.
- **Execution.** Use one typed planner and evidence pipeline for Playground, suites, CLI, CI, desktop and collections. Pin inputs at launch. Retain immutable results and interrupted runs. Serialize writes per worker, honor the shared worker limit and cancel queued jobs safely. Recover only owned orphan resources. Keep drafts usable without Docker.
- **Truth in results.** Store execution outcome, assertion outcome, failure layer, provenance and evidence completeness independently. A matched expected rejection passes its assertion while the rejection stays visible. Invalid inputs, missing observations, timeout, transport failure and unsupported capabilities cannot satisfy a contract rejection. Display unknown, unavailable and zero distinctly.
- **State.** Preserve the modes in [lab types](../../src/core/lab-types.ts). Live lazy reads may span ledgers. Captured observations cover only recorded reads. Historical data needs verified coverage. Private overlays are derived. A saved report is evidence. A durable checkpoint needs compatible state and a qualified restore path. Show source network, ledger range, protocol, effective time, backend, authorization profile and connectivity on reports.
- **Capability checks.** Extend the [handshake](../../src/core/capabilities.ts) and backend-specific qualification tests. An absent, mismatched or unproven feature stays disabled with a reason. Enforce the same decision at the API and CLI. Never silently switch network, worker, authorization policy or protocol.
- **Privacy.** Default to local-only work. No hidden telemetry, secret imports, raw database imports, automatic public writes, arbitrary RPC destinations or execution of commands from project files. Preserve Host, Origin, session, project and desktop launch protections. Bound files, parsing depth, generated cases, logs, memory, deadlines and concurrency. Redact diagnostic exports and sanitize untrusted labels and XDR display.
- **Compatibility.** Preserve existing scenarios, snapshots, projects, fixtures, historical reports and CLI invocations. Schema changes require backup, migration, validation, rollback and an old-file fixture. Keep existing limits unless a measured change is reviewed. These include 1 MiB WASM, 32 MiB project and fixture envelopes, four concurrent workers, ten actors, fifty steps and durable checkpoint quotas.
- **Scope.** Local team collaboration uses reviewed files, Git and CI. Exclude hosted multi-tenancy, billing, public marketplace publishing, AI generation, a full IDE, mainnet submissions and real-fund custody. A desktop build should run the same engine as the local server.

## P0 · Developer loop

### M01 Guided project creation and first simulation

**Start.** Reuse Projects, Files, testnet import, bundled examples, typed arguments and worker controls. Show “New project” and “Resume” on Overview. Offer five paths with distinct outcomes.

| Path | Required result |
| --- | --- |
| Empty | A named project, empty counts and a next action. No automatic example or worker. |
| Local WASM | Validate extension, size, magic, digest, spec, constructor and supported types. Show inspection-only reasons before deploying. |
| Deployed testnet contract | Validate the address, preview source ledger and code identity, fetch through the existing read-only importer and distinguish code from captured state. |
| Template | Show requirements, licenses, roles and steps. Load verified bundled artifacts in one action. Show a precise repair action for missing files. |
| Restore | Preview format, size and counts. Validate all references, import as a new project and explain which runtime state must be rebuilt. |

1. Check local API, tool and worker readiness first. Show missing dependencies with per-platform repair guidance, retry and a draft-only route. Reuse the no-worker prompt and offer both **Draft scenario** and **Start environment**.
2. Suggest roles from declared template metadata, constructor parameters and known interfaces. Discover only declared artifact dependencies, explicit address references and approved captured reads. Bound depth, display cycles and ask the user to resolve ambiguous addresses. Dynamic calls may remain unknown.
3. Present a reviewable deployment plan, constructor inputs, actor and typed invocation. Show exact raw units alongside token display amounts. Never submit a guessed call. Allow editing, going back and resuming after refresh.
4. Start the selected private worker, deploy and simulate. Show output, expected rejection if configured, estimated resources and the effect of simulation on state. Offer Apply separately, Save as scenario including a reviewed negative test, and Open inspector.

**Acceptance.** Exercise all five paths, malformed WASM, an unsupported type, a missing template, project-name collision, relay timeout, cancel and retry. No partial project appears after a failed restore. In a clean profile with dependencies installed and fixtures prepared, time from selecting New project through the first rendered successful private simulation. Record elapsed time locally for at least three fresh attempts and one observed newcomer session. Target each under five minutes. Report setup time and failures separately and keep the newcomer gate open if no participant is available.

### M02 Contract versions and safe upgrades

**Model.** A project owns logical contracts. Each version pins one immutable SHA-256 artifact, interface fingerprint, import provenance and creation metadata. Keep a display label and movable baseline/current pointers. Allow multiple experimental versions. Point new scenarios at a resolved immutable version when saved. Changing the current pointer affects future defaults only.

- Group versions under Contracts with Add version, Compare, Set baseline, Set current, Archive and usage counts. Reimporting identical bytes for that contract opens the existing version and may add provenance. Never group by filename alone. Preserve distinct logical instances of the same library.
- Compare constructors, functions, parameter order, names and types, returns, errors, events where available, and recursively referenced structs, enums, unions, options, maps, tuples and vectors. Handle recursion safely. Classify identical, additive, breaking and unknown with affected paths and scenario steps. Flag field or name binding changes. Require explicit reviewed remapping and exact conversions in a derived copy. An ABI match gives no guarantee of matching behavior.
- Run version A and B from equivalent clean initial states. Replace only the selected deployment alias and its pinned code. Freeze dependencies, input values, actor mapping, clock and backend. Record generated address mappings and unavoidable differences. Block claims of a controlled comparison when initial conditions differ. Open M04 at the first divergence.
- Offer a separate **Upgrade in place** experiment only for a verified contract upgrade entry point on a disposable private branch. Record old and new executable hashes, upgrade authority, preconditions, migration call, postconditions and state changes. Verify identity after each transition. On failure preserve evidence and discard or restore the branch. Never mutate the parent or automatically promote the candidate.

**Acceptance.** Migrate a multi-deployment legacy project, reopen and reproduce the old run, compare additive, breaking and nested type changes, block deleting a used version, verify every deployed alias and demonstrate a successful and a rejected upgrade on a real supported fixture. A fresh redeployment cannot pass the upgrade gate.

### M03 Test suites and data-driven cases

A suite is an ordered, revisioned list of pinned scenario revisions with named typed parameters, case rows, optional shared setup and teardown, required capabilities and a stop policy. Provide Create, Edit, Duplicate, Reorder, Select cases, Run selected, Run all, Cancel, Rerun failures and Export. Record which suite and revision produced each report.

- Bind variables by stable step ID and typed argument path. Show value precedence from scenario default to suite default to case override. Preserve explicit zero, false and empty option. Reject ambiguous names, missing variables, cycles, incompatible bindings and lossy numeric conversions before allocating a worker.
- Support pasted and imported UTF-8 JSON and CSV with quoted fields, explicit headers, validation by row and column and a preview. Keep numeric lexemes exact. Never evaluate formulas. Provide deterministic boundary rows around zero, type limits, balances and user-specified thresholds. Deduplicate generated cases, preview size and require confirmation before running.
- Run setup on clean state for every case, or clone a verified immutable prepared checkpoint into an independent branch per case. Always attempt bounded teardown after setup starts when a worker is available. Preserve the primary failure and any secondary teardown error. Destroy disposable state on every exit. Default to serial execution and continue after failed cases. Fail-fast stops scheduling, records skipped cases and drains or safely cancels active work.
- Display counts for passed, failed, invalid, blocked, interrupted, cancelled and skipped. Show matched negative assertions, regressions, recovered cases, added and removed cases, duration and resources. Preserve original results when rerunning a subset.

**Reference matrix.** Use a signed integer token amount and an independently reset balance of 100 for a deposit fixture whose policy rejects nonpositive values. Declare actual error codes in that fixture.

| Input | Expected execution | Required assertion |
| --- | --- | --- |
| -1 | Contract rejection | Correct negative-amount error and unchanged balance |
| 0 | Contract rejection | Correct zero-amount error and unchanged balance |
| 1 | Applied | Account 99, vault 1 |
| 100 | Applied | Account 0, vault 100 |
| 101 | Rejection | Insufficient balance and unchanged state |

**Acceptance.** Execute this matrix through UI and CLI. A negative `u64` row must instead be invalid before execution. Test corrupted CSV, extreme `i128` values, setup and teardown failures, two simultaneous suites, cancellation, worker crash, restart and a candidate breaking exactly one case. State and outputs must be independent of case order.

### M04 Visual inspector and regression comparison

Replace the JSON-only comparison experience with a structured inspector. Keep downloadable, sanitized JSON and raw XDR where safe.

1. The left pane lists phases, cases, steps and observed call frames. Select the first failure by default. Show nested frames only with actual trace evidence. In its absence show a flat ordered timeline, with authorization trees in their own view. Mark truncated or incomplete streams.
2. The selected step shows function, alias, digest, caller, typed inputs, resolved references, source ledger, simulation vs application, return value or layered error, expected vs actual and recovery guidance. Link back to the exact editable step in a copy.
3. Tabs cover decoded events and topics, diagnostic logs, authorizations and subinvocations, footprint, CPU, memory, resource estimates, measured fees, ledger key changes, TTL and sanitized raw/decoded XDR. Handle malformed records without losing neighboring entries. Label simulated writes as proposed, reverted effects separately and committed changes only from confirmed evidence. Separate a recorded read from a complete storage diff.
4. Compare reports, branches and versions with aligned cases and stable step IDs. Explain input, signer, time, dependency and backend differences before comparing outputs. Highlight added, removed, reordered and changed steps, error domain/code, assertion changes, ordered events, auth differences and per-key before/after values. Show absolute and relative numeric deltas with units. A zero baseline has no percentage. Missing evidence cannot imply equality. Preserve raw addresses when showing alias mappings.
5. Offer Show changes only, First divergence, Next failure, Copy local link, Export comparison and Branch before step when a compatible starting state exists. Replaying a prefix must be explicit. Keep the original immutable.

**Acceptance.** Find the M03 regression without reading JSON, inspect an escrow rejection with unchanged storage, distinguish a changed authorization from a changed event with equal counts, verify rollback on a failed apply and open a legacy partial report. A real trace probe must prove nested frames before enabling them. Keep original 01c Fibonacci under the normal host budget and report the actual budget error until a genuine supported execution succeeds. Store any diagnostic profile separately.

## P1 · Simulation fidelity

### M05 Environment studio, overrides and portable branches

Unify existing actors, controls, advances, overrides and checkpoints in Environments. Separate a saved recipe from its active runtime and a frozen snapshot. Preview the effective backend, state source, clock, unsigned or signed profile, worker capacity, initial deployments and pending changes before Start.

| Control | Required behavior and evidence |
| --- | --- |
| Actors and assets | Edit roles and native XLM independently from SEP-41 balances and classic asset trustlines. Require issuer, asset identity and decimals where applicable. Show funding or trustline operation, actual before/after and restrictions. |
| Time and ledger | Support relative ledgers and seconds or absolute targets. Validate monotonicity, range and backend rules. Read back effective sequence and timestamp, persist replayable steps and expire previews. Rewind by restoring a branch. |
| Storage and code | Select a known key, decode type and durability, show old and proposed value or explicit deletion, validate ownership and contract identity. Offer reversible private overlays on supported profiles. Keep artificial code override distinct from M02 upgrade testing. |
| Oracle | Show original price, scale, timestamp and provenance. Apply an exact percentage or absolute replacement and age independently. Distinguish historical quote time from a derived fresh test timestamp. |
| Faults | Inject deterministic latency, timeout, dropped read or unavailable response at a named private relay operation and ordinal. Bound duration and repetitions. Record rule, attempt and recovery. No user-supplied destinations, host-wide changes or interference with other workers. |
| Snapshots | List parent run, fork step, clock, protocol, size, signer requirements, reachable sources and children. Support save, rename, restore to new worker, branch, compare, safe delete and portable export/import with compatibility preview. |

Require a stable boundary and matching revision for snapshots. Include positive and absent reads, tombstones, overlay, TTL, clock, deployments, bindings, cursor, receipts and non-secret authorization context. Validate content hash, schema, worker identity, network, actor compatibility and quotas before switching. Roll back partial imports and preserve an old worker until the replacement succeeds. Never enable upstream access to restore an offline capture. If frozen restoration is unavailable, offer replay from the fixture and identify the difference.

**Acceptance.** Save at balance 80, branch to 95, restart the backend, restore 80 and create a second independent result. Compare keys, deletion, time, aliases and receipts. Repeat from a portable copy in a clean profile. Verify real SEP-41 changes, unsupported trustline controls, a recorded advance, a relay failure confined to one worker, recovery, stale mutations, quota overflow and interrupted restore. Check in-memory and durable limits separately.

### M06 Authorization and transaction admission

Offer explicit profiles in project setup and in every report. Keep trusted local execution and the current private source-signature profile available. Show exactly which checks each enforces. Add stronger profiles only after independent backend qualification.

- Separate envelope validity, account admission, Soroban authorization credentials and contract business logic. Model source account, sequence, time bounds, fees, signer weights and thresholds independently from address authorization, nonce, expiration, invocation scope and custom account policy. Show the first rejecting layer and what was actually consumed.
- Evaluate a pinned isolated standalone backend alongside Fork using the existing adapter. Pin image digest, protocol, network identity, readiness, funding and teardown. Validate the same scenario interface and evidence shapes. Publish capability differences. A standalone run cannot silently replace Fork.
- Use disposable private actors, explicit signer selections and missing-signer tests. Keep private key material out of the renderer, SQLite, fixtures, CLI arguments, logs and reports. Rebinding after restart needs explicit consent, dependency remapping, a derived identity record and a compatibility check. Reject replay requiring unavailable identities when semantics cannot be preserved.
- For custom wallets require real host invocation of `__check_auth` with the correct invocation context. Directly invoking a wallet helper is a diagnostic only. Keep admission costs and sequence effects separate from reverted contract writes.

**Acceptance.** Prove valid single-source and weighted multi-signer success, insufficient weight, wrong role, missing signer, invalid sequence, expired credentials, repeated nonce, changed invocation and a valid contract-level rejection. Run original 07d multisig and 07e wallet fixtures through positive and negative paths, verify balances and actual auth evidence. For an unqualified backend test the disabled UI, API and CLI path and keep the capability open.

### M07 Verified historical execution and contract lifecycle

Add an explicit source selector for live reads, frozen captures, verified historical data and derived overlays. Allow selection by network and exact ledger, with source identity, available range, protocol and integrity information. Keep the current synthetic history dataset labelled as a reader test.

1. Define a bounded, approved archive source adapter supporting immutable ledger headers, verifiable continuity to a trusted anchor, contract instances, executable WASM, dependency state, TTL and existence proofs or complete coverage. Separate present, proven absent, unavailable, unsupported and provider error. Reject gaps, inconsistent hashes, mixed networks and out-of-range requests.
2. Materialize a read-only base at the chosen ledger. Resolve nested dependencies at that ledger, verify each code digest and use a compatible host. Execute a real WASM invocation in an isolated overlay with live fallback disabled. Record the source ledger separately from subsequent local advances and include provenance in snapshots and exports.
3. Test last-live ledger, first expired ledger, extension, temporary entry removal, persistent archival, restoration and re-entry with real host/storage enforcement. Check code and instance lifetime separately. Distinguish unsupported restoration, absent data and expired state. Displaying TTL metadata or aging an oracle timestamp does not qualify.
4. Cache verified data with explicit limits and invalidate on integrity or network mismatch. Record which entries are independently validated and which rely on the provider. Offer the user a reason and a different source when coverage is insufficient.

**Acceptance.** Execute the same contract at two verified heights where state or code differs. Reproduce each offline with zero live reads and distinct expected results. Prove corruption, header gap, missing key evidence, genuine absence and protocol mismatch behavior. Save before expiry and branch into extension and archival/restoration. Keep connected-provider qualification separate from local historical execution and lifecycle qualification.

## P2 · Team workflow

### M08 Local Rust and Soroban projects

**Desktop path.** Grant a folder using a native picker. Validate the canonical root and Cargo workspace members before accessing source. Discover candidate Soroban crates, target, manifest, lockfile and toolchain requirements. Let the user map a crate to a logical contract. Explain that build scripts and procedural macros execute local code. Require explicit trust before executing any build or metadata command that can run code. Bind trust to the local root and reviewed configuration, revoke on consequential changes, and provide Forget folder.

- Build through a fixed argument vector with a pinned compatible toolchain, locked dependencies and isolated writable output/cache. Disallow arbitrary shell strings, unexpected tool overrides, secret environment inheritance, Docker socket and network by default. Require a distinct reviewed dependency preparation step. Resolve symlinks and WSL paths inside the grant. Decline unsafe or unsupported isolation with a recovery action.
- Stream bounded diagnostics by crate, source file, line and column. Open only authorized paths. Preserve source edits and the last good WASM on failure. Cancel the process tree safely. Compare digest, register a new version only when bytes change and offer ABI review before switching.
- Watch mode is opt-in. Debounce writes, ignore build output, suppress stale completions and run at most one build per project with one coalesced rerun. Offer explicit automatic private suite reruns on a successful build. Never auto-promote a baseline or trigger public operations. Stop watchers on revocation, close or project switch.
- Keep browser users on local file upload and Files registration. Do not imply the server can read arbitrary browser folders.

**Acceptance.** Build a multi-crate fixture on Linux and Windows with WSL2, including spaces and Unicode in paths. Verify identical rebuild, changed ABI, compilation error with location, missing toolchain, untrusted project, path escape, rapid edits, cancel, restart and revoked access. Imported project files cannot grant build privileges.

### M09 CLI, CI and regression policies

Provide a repository-local configuration with reviewed relative paths, version pins, suites, fixtures and thresholds. Use the same typed plans, state rules and comparator as the UI. Output concise text by default and versioned JSON or JUnit for automation. Keep machine output on stdout or the requested file and diagnostics on stderr. Publish command examples and error codes in help and documentation.

- Support initialization, explicit trusted builds, all or selected tests, report conversion, A/B version runs and comparison of existing reports. Preserve `run`, `capture`, `fixture`, `history`, `backup`, `cleanup`, Stage 1 and the existing two-report `compare` interface.
- Default CI tests to offline private execution. Missing prerequisites and unavailable observations fail closed. Never auto-fetch, sign publicly, start release jobs or rewrite expected results. Separate safe validation from trusted native builds, Docker workers and protected release jobs.
- Allow policies for new failures, changed assertions or outputs, unexpected storage or auth changes, and absolute or percentage fee, CPU and memory budgets. Require comparable measurements and explicit units. Explain violations per case and distinguish missing metrics. Updating baselines requires a reviewed change.
- Produce a machine report with stable IDs, qualified backend, schema, provenance, evidence references, comparable inputs, duration, skipped reasons and policy verdict. Sanitize paths, XML characters, formula-like exports and untrusted text.

**Acceptance.** From a clean checkout, run a passing suite, a one-case regression, an expected rejection, an unavailable capability, an invalid manifest, a budget breach and a cancelled run. Compare UI and CLI verdicts. Parse the JSON and JUnit with independent readers, check exit codes, collect artifacts on failure and record an actual hosted workflow run before claiming hosted CI verified.

### M10 Shareable debugging sessions

Add **Share failure** to Inspector and history. A sender selects a case, step and minimum replayable state. Preview all exported fields, names, addresses, data sizes, omissions, redactions and signer requirements. Offer evidence-only export when replay is impossible.

- Reuse bounded project, fixture, report and checkpoint validators. Include pinned artifacts and dependencies, scenario revision, exact case, state source, environment, backend requirements, actor roles, assertions, error location, provenance, expected original result and an integrity manifest. Include only selected dependencies. Exclude credentials, tokens, private paths, trust permissions, raw SQLite, executable payloads other than validated WASM and unrelated project content.
- Import only after validating schema, sizes, references, digests, network, secrets policy and capabilities. Show a preview. Create a new project and remap local IDs atomically. Preserve the original evidence separately from any new execution. Never run on import.
- Offer **Replay offline**, **Compare to original** and **Branch with changes**. Reject absent observations without network fallback. Show the first divergent value or missing prerequisite. Only advertise reproducibility after a fresh-profile replay matches the recorded failure layer, step, error and selected state predicates. Label signer rebinds and materially redacted cases as derived.

**Acceptance.** Transfer a real failing case to a clean second profile, prove zero upstream attempts, reproduce the failure, change one input on a branch and compare. Exercise missing observations, corrupt manifest, unsupported version, oversized content, foreign references, unavailable signer, import cancellation and collision. Demonstrate that a redacted evidence-only bundle cannot execute.

## P3 · Ecosystem and distribution

### M11 Versioned ecosystem collections

Extend the existing declarative catalog. Keep demos separate from an installed project. Each package must declare identity, attribution, license, exact artifact digests, upstream versus local source, network, modes, roles, asset units, typed variables, verified operations, prerequisites, ABI compatibility, fixtures, positive and negative scenarios and expected assertions. Resolve into a preview before installation. Support pinned upgrades with a diff, rollback, uninstall with dependency checks, offline use and fresh-project import. Reject arbitrary scripts, RPC URLs and unrecognized operations. Existing presets can supply cases once verified against the pinned collection.

| Collection | Minimum workflow | Evidence needed |
| --- | --- | --- |
| Reflector | Read a verified testnet quote, replay a local baseline, inject −30%, lower the threshold, then age the quote independently. | Source contract, asset, precision, ledger, raw quote and original time. True, false, true and false respectively, plus replay with no upstream calls. |
| Trustless Work | Retain private single-release escrow with USDC, early-release rejection, approval, authorized release and fee-adjusted payouts. Qualify public testnet separately. | Exact balance deltas for client, escrow, receiver and platform. Distinguish local fixture, API response, public simulation and confirmed receipt. |
| Blend | Supply, collateralize, borrow, change oracle price and exercise liquidation. | Position, debt, collateral and liquidation deltas. Reject unsafe borrowing and premature liquidation. |
| Soroswap | Add liquidity, quote, swap with minimum output and remove liquidity. | Exact reserve, LP share and balance changes. Reject excessive slippage without changing reserves. |
| Aquarius | Initialize or select a pool, deposit, swap and withdraw. | Pool identity, fees, reserves and shares. Check an invalid withdrawal or limit. |
| DeFindex | Deposit into a vault, allocate to a strategy, observe returns or loss and redeem. | Asset and share accounting including rounding. Reject unauthorized strategy changes. |
| OpenZeppelin | Assign and revoke roles, execute an upgrade and exercise smart-account authorization. | Permission transitions, executable hash and preserved state. Reject revoked roles and insufficient signatures on qualified profiles. |
| Stellar Asset Contracts | Configure issuer, asset and trustline, mint or fund, transfer and test asset controls. | Exact asset identity, trustline limits, authorization and balances. Show failure for missing trustline or unauthorized transfer. |

**Independent public gate.** Follow [builder specification sections 6 and 7](../builder-spec.md). Revalidate official development API, testnet destination, ABI, roles, fees and signer path before use. Use dedicated test identities and a new engagement. Decode and validate transaction intent, signer, arguments, network, sequence, time bounds and fee before each signing or submission. Require fresh explicit user authorization for each public signing and submission action. Keep credentials outside the project and reports. Serialize per account, persist the expected hash before submission and reconcile unknown outcomes through the verified RPC before any retry. No mainnet.

Record confirmed deployment and code identity, funding, milestone completion, approval, wrong-role simulation and unchanged release flag and balances, then authorized release, fee rounding, actual recipient delta and final receipts. HTTP refusal alone does not establish contract rejection. A local escrow success cannot close this gate. Keep public execution disabled if any prerequisite is missing.

**Acceptance.** Install and run each package in a clean project, repeat from pinned offline inputs where supported, reject modified ABI or missing dependencies, upgrade and undo without changing historical runs. Verify provenance and real contract execution for every advertised upstream flow. Keep synthetic fixtures visibly identified and separately scored. Record the public gate independently.

### M12 Installable Linux and Windows desktop releases

Use the existing Electron shell, private backend and per-user profile. Ship a Linux x64 AppImage and a native package for a documented supported distribution, plus a native Windows x64 installer with a managed connection to a supported WSL2 backend. Publish a tested support matrix. Keep the local web workflow usable.

- **First run.** Detect OS, storage, permissions, toolchain, Docker engine, image pins and available disk. On Windows inspect WSL2, distro, path translation and Docker integration. Offer specific repair steps and retry. Explain downloads or privileged changes before requesting consent. Keep inspection and drafting accessible during outages.
- **Lifecycle.** Default to stopping owned workers on quit, with explicit opt-in background operation and a visible stop control. Recover after renderer crash, backend death, stale profile lock, sleep and WSL restart. Preserve one writer, stable origin, per-launch token, sandboxed renderer and narrow sender-validated IPC. Automate dialogs for project, bundle and build folder access.
- **Data recovery.** Schedule local consistent backups, including before schema and application updates. Show data location, quota, coverage, freshness, retention and restore preview. Explain which browser files require separate project export. Validate before restore, use a new profile by default, retain a recovery copy on replacement and never prune unrelated files. Preserve user projects at uninstall by default.
- **Distribution.** Generate reproducible manifests, platform artifacts, checksums, dependency inventory, licenses and release notes. Separate beta and stable. Use protected signing and platform verification. Support opt-in updates with authenticated metadata, expiry, rollback protection, identity and channel checks, download limits, atomic install, health check and recovery of the previous verified binary and compatible data. Keep test trust roots isolated.
- **Offline.** After provisioning, start without external connectivity, run a bundled private suite from frozen observations, inspect, export, restart and reopen it. List any capability requiring network before the user starts it.

**Acceptance.** On a clean supported Linux machine and native Windows 11 with WSL2, test install, onboarding, repair, first simulation, build, native dialogs, offline restart, update, tampered or expired update rejection, power loss, rollback, backup restore and uninstall. Include spaces and Unicode paths, locked files and insufficient disk. Record OS builds, package digests, versions, logs and screenshots. Helper tests, an unsigned archive or disposable signatures cannot close native release gates. Publication is a separate authorized operation.

## Release evidence and product measures

| Measure | How to decide |
| --- | --- |
| First simulation | Record M01 timings and blockers with consent. Separate installation time. |
| Iteration correctness | The known M03 bug changes exactly one case. Inspector and CLI agree on the first divergent step and the repaired candidate clears it. |
| Reproducibility | On two clean profiles the same pinned inputs reproduce all semantic verdicts. Explain permitted run IDs, durations and identity changes. Count attempted upstream reads during offline runs. Target zero. |
| Reliability | No unexplained failed requests, uncaught page errors, cross-project reads, orphaned owned workers, lost projects or secret-bearing exports in the release test set. |
| Performance | Record cold launch, worker ready time, suite throughput, snapshot restore, replay, large diff rendering, memory and disk growth. Establish baseline and reviewed thresholds on fixed hardware before enforcing regression budgets. |
| Release claims | Every advertised capability has a reproducible passing check, known limits, evidence date, environment and owner. A skipped, failed or unavailable check keeps its gate open. |

Use the [implementation plan](implementation-plan.md) for schemas, dependency order, implementation slices, test commands and release review. Do not declare the full roadmap complete while any required outcome remains unverified.
