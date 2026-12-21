# Implementation plan

[Product specification](spec.md) · [DeepSeek instructions](DEEPSEEK.md) · [Earlier evidence](../implementation-status.md)

Follow this plan against the complete working tree. Each numbered slice is a reviewable change with tests, documentation and evidence. Follow the milestone numbers unless an independent task can proceed while a dependency is blocked. File names for additions, interfaces, limits and commands below are proposed designs. Confirm existing equivalents before creating new ones. Keep the application usable after each slice.

## Start and resume

1. Record `git status --short`, `git rev-parse HEAD`, tool versions, lockfiles, image digests, OS and the current capability matrix. The reviewed baseline had uncommitted tracked **and untracked** sources. Check for `src/core/fixture.ts`, `src/core/capabilities.ts`, `desktop/ipc.cjs`, `collections/reflector.json` and `ops/fixture-smoke.mjs`. If a different checkout lacks them, identify missing work, preserve existing files and restore equivalent prerequisites before relying on them.
2. Read the current [status](../implementation-status.md), [developer workflow](../developer-workflow.md), [desktop guidance](../desktop.md), [security review](../security-review.md) and the matching sections of the [previous technical plan](../deepseek-implementation-prompt.md). Check actual code and reproduce baseline failures in disposable data roots. Never reset the user's checkout or use their active personal project to test migrations.
3. Create `docs/product-roadmap/progress.md` during implementation. Add one row per slice and separate external gates. Record status, code paths, test command and result, evidence location, environment, remaining blocker and next action. Use pending, in progress, partial, blocked or verified. Preserve prior observations. Store large outputs in ignored `artifacts/product-roadmap/<date>/<slice>/` with a sanitized summary in the ledger.
4. On resume inspect the diff and ledger, retest the most recent boundary, then continue at the first unmet dependency. A blocker affects its dependent capability only. Keep independent work moving. A disabled control with a precise reason is useful progress and leaves the real execution gate open.

## Foundation F00

- **F00.1** Baseline. Run the checks below. Inventory current API actions, CLI flags, SQLite schema versions and browser storage. Save golden v1 project, fixture, scenario, multi-alias run, signed capture and legacy report examples using disposable actors. Record owned Docker inventory before and after tests. Confirm the normal workspace starts empty and demos are scoped separately.

- **F00.2** Shared identities and storage. Establish project-scoped stable IDs, immutable revisions, artifact pins and a versioned execution plan. Extend existing stores and browser-safe types. Keep the CLI and UI on the same resolver. Implement the transactional migration and import strategy below before switching writers.

- **F00.3** Capability and evidence contracts. Add capability requirements and explicit unavailability reasons to preflight, job planning and inspection. Carry source, execution, assertion, provenance and evidence completeness separately. Preserve unknown fields only where existing schema permits. Add negative tests for missing backend fields and an unsupported profile.

- **F00.4** Early dependency checks. Inventory actual Windows, Docker, WSL2, archive, credential and protected signing availability. Prepare the read-only public prerequisites checklist in M11.2. Investigate the 01c budget error on the unchanged baseline. Record current 07d and 07e behavior. Do not raise default limits or enable remote writes to clear a gate.

## Work breakdown

Each milestone below maps to the same ID in the specification. Implement backend contracts first, exercise them with a small real fixture, then connect UI, export, regression tests and help. Keep changes reviewable as separate diffs. No automatic commits or pushes.

### M01 Guided start

Requires F00. Build the first simulation path before extending the editor.

- **M01.1** Extend `web/projects.ts`, `web/workspace.ts` and `web/routes.ts` with the five entry paths, resumable draft, readiness checks and explicit local links. Introduce navigation destinations as their real views land.
- **M01.2** Reuse `web/files.ts`, `web/wasm-file.ts`, `src/core/example-loader.ts` and `src/core/testnet-import.ts`. Implement dependency preview, artifact validation, role suggestions and failure recovery. Keep reference-only addresses distinct from imported code.
- **M01.3** Reuse `web/typed-editor.ts`, `web/lab-editor.ts` and `web/lab.ts` for preview, deployment, simulation and Save. Add browser tests for every path, local timing evidence and a getting-started guide. Verify restart and retry.

### M02 Version management

Requires F00.2 and M01 import. A/B runs first use a single existing scenario.

- **M02.1** Add project contract/version records, pointers and reference checks to `src/core/playground-store.ts`, `src/core/lab-store.ts` and `src/core/projects.ts` as appropriate. Extend `project-file.ts`, `lab-types.ts` and project-scoped actions. Test migration, duplicate bytes and deletion across projects.
- **M02.2** Build an ABI comparator using `src/core/playground-spec.ts` and `playground-inspect.ts`. Add fixtures for nested types, parameter rename, recursion, constructor changes and unsupported types. Expose the diff, pins and affected usages in `web/artifacts.ts`.
- **M02.3** Add paired clean runs using `src/core/lab.ts` and `run-compare.ts`. Verify every alias including children against its digest. Add an explicit upgrade fixture with state migration, rollback and bad authority. Use existing branches first, then retest portability after M05.

### M03 Suites

Requires M02 pins. The runner must work before adding batch UI.

- **M03.1** Implement a versioned suite parser, explicit bindings, fixture dependencies, bounded CSV/JSON parser and preview, deterministic generator and validation in shared core modules. Add the five-row contract and scenario fixture in `contracts/` and test assets.
- **M03.2** Implement persistent jobs, revision pins, isolated setup, teardown, cancellation, restart reconciliation, summary counts and rerun selection. Integrate with `lab.ts`, `lab-worker.ts` and `lab-recovery.ts`. Do not create a separate worker pool.
- **M03.3** Add Test suites, a case table, progress, filtering and history. Reuse `web/scenarios.ts` and typed editors. Expose the core runner through a minimal CLI test path now. Complete its stable command and reporting surface in M09. Demonstrate the reference matrix in both.

### M04 Debugging

Requires M02 paired reports and M03 result IDs.

- **M04.1** Extend `src/backends/fork/private-sandbox.ts`, `src/core/lab-debug.ts`, `storage-diff.ts` and worker evidence as required. Qualify real call frames separately. Keep legacy reports readable. If changing `ops/fork30/worker.patch`, rebuild from pinned sources, update integrity records and rerun compatibility.
- **M04.2** Implement deterministic alignment, full evidence deltas and comparability checks in `src/core/run-compare.ts`. Test reordered steps, equal counts with different payloads, missing metrics, expected failures, rollbacks and large values.
- **M04.3** Build Inspector and Comparisons in focused modules beside `web/lab.ts`. Add first divergence, contextual step edit, raw views and lazy large data rendering. Rehearse the bug → fix → rerun journey. Resolve or report 01c with the actual host trace.

### M05 Environment studio

Requires F00.3 and M04. Can start worker qualification earlier.

- **M05.1** Consolidate actor, time, balance, trustline, storage, code and oracle controls in `web/lab-controls.ts` and Environments. Reuse `src/core/overrides.ts` and `lab-worker.ts`. Add preview tokens tied to run revision with stale-preview rejection. Include a live token probe and browser tests.
- **M05.2** Add deterministic bounded faults in `src/backends/fork/relay-server.ts` with run-specific state and a strict allowlist. Record effective clock changes and fault triggers as replayable actions. Verify timeout recovery and isolation.
- **M05.3** Complete durable state export/import, lineage and frozen restore in `lab-store.ts`, `lab.ts`, `fixture.ts` and `src/backends/fork/offline-relay.ts`. Exercise the 80 → 95 journey with a second profile. Reject partial restoration if full state cannot be reconstituted.

### M06 Authorization

Requires F00.3, M03 and M05 actor identity rules. Standalone evaluation can begin after F00.

- **M06.1** Extend `src/core/authorization.ts`, `wallet.ts` and `fixture-rebind.ts` with explicit admission, credential and wallet outcome fields, private signer ownership and expiry. Add test cases per rejection layer.
- **M06.2** Qualify `src/backends/standalone/quickstart.ts` with a pinned image and isolated network. Generalize backend identity in `capabilities.ts`. Run identical scripts against each backend, document differences and expose only proven checks.
- **M06.3** Add weighted signer and host-authenticated smart-account flows. Complete original 07d and 07e probes, credential replay, missing signatures, nonce and expiry tests. Display the failing layer, role, effective policy and verified state deltas.

### M07 Historical execution and TTL

Requires F00.3 and M05. Provider integrity work can start independently of M06.

- **M07.1** Extend `src/core/history.ts`, `public-rpc.ts` and `src/backends/fork/host-reads.ts` for trusted anchors, verified range resolution and explicit absence. Retain the synthetic reader smoke. Add genuine archived data with provenance and redistribution permission.
- **M07.2** Execute imported historical code and dependencies at two pinned heights using the correct host with live fallback forbidden. Integrate the selector, replay and snapshot provenance. Test gaps and corrupt imports.
- **M07.3** Qualify lifecycle behavior with real temporary and persistent entries, code, instance TTL, extension and restoration. Keep expiry, extension and restoration capabilities independently gated. Verify in UI and CLI.

### M08 Rust projects

Requires M02, M03 and existing desktop IPC. Does not depend on a historical provider.

- **M08.1** Add native folder grants, read-only Cargo discovery, trust review and revocation in `desktop/main.cjs`, `preload.cjs`, `ipc.cjs` and `wsl.cjs`. Keep canonical host paths out of renderer-controlled requests.
- **M08.2** Implement a bounded build service shared by CLI and desktop. Validate tools, isolate execution, parse Cargo diagnostics, limit logs, cancel children and register only verified outputs. Add Linux and WSL2 test projects.
- **M08.3** Add watcher controls, digest deduplication, last-good status, ABI review and optional suite reruns. Verify rapid writes and stale completions, crash cleanup and browser fallback.

### M09 CLI and CI

Requires M02–M04. Build support uses M08. Land suite reporting independently if desktop work is blocked.

- **M09.1** Extend `src/cli/main.ts` and `run.ts` using the proposed command contract below. Add manifest validation, unattended policy, JSON and JUnit serializers, help and exit-code tests.
- **M09.2** Implement explicit comparison policies, reviewable baselines and threshold evaluation in shared core code. Add end-to-end command fixtures and UI parity tests.
- **M09.3** Extend `.github/workflows/checks.yml` and `.github/actions/setup-worker/action.yml`. Pin third-party actions to reviewed revisions, minimize permissions and isolate untrusted validation, trusted worker tests and release credentials. Collect sanitized results even on failure. Record hosted evidence separately from local workflow validation.

### M10 Debug bundles

Requires M02–M05. Integrate M06–M07 only for supported sources and authorization profiles.

- **M10.1** Implement dependency selection, redaction preview, manifest hashing and bounded validation using `project-file.ts`, `fixture.ts` and checkpoint parsers. Add golden exports for replayable and evidence-only cases.
- **M10.2** Implement preview and atomic import as a copy, explicit frozen replay and first-divergence checks. Extend Inspector, Projects and desktop dialogs. Test corrupted and misleading bundles.
- **M10.3** Reproduce an actual failure on a second clean profile with network attempt counters, edit one value on a branch, compare, export and reopen. Include a signed case where rebind must be declined.

### M11 Integrations

Depends on M02–M04 for collection installation and review. Start the separate public prerequisites check at F00.4. Add each package as a separate reviewable change.

- **M11.1** Extend `collections/`, `src/core/collection-types.ts`, `collections.ts`, `web/integrations.ts` and preset resolution. Add installation diff, upgrade, rollback and safe uninstall. Reprove Reflector live capture, frozen replay and private Trustless Work exact payouts.
- **M11.2** Complete the public preparation path in `src/core/trustless-work.ts` and its journal. Test intent validation, account serialization, restart and unknown outcomes locally. Record credentials, signing permission and public lifecycle as distinct gates. Only perform individually authorized testnet operations.
- **M11.3** Deliver Blend, Soroswap, Aquarius and DeFindex in that order. Reuse existing real presets and captured fixtures where valid. Verify each package against its own pinned dependencies and the assertions in the specification.
- **M11.4** Deliver OpenZeppelin and Stellar Asset Contracts. Connect signed controls and trustlines only where qualified. Produce one compatibility table with source revision, artifact digests, licenses, operation coverage and actual outcomes per collection.

### M12 Desktop and release

Requires M08, M09 and M10 for full application delivery. Start native platform probes and packaging infrastructure earlier. Do not hold Linux work for Windows availability.

- **M12.1** Complete startup diagnostics, repair, launch policy, quit/background lifecycle, scheduled backups and restore in `desktop/`, `src/core/backup.ts` and `web/desktop.ts`. Test native dialogs and interrupted upgrades.
- **M12.2** Extend `ops/package-desktop.mjs` and package smoke coverage to Linux AppImage, a native package and Windows installer. Follow [Windows testing](../../desktop/WINDOWS-TESTING.md). Test path mapping, profile locking, offline startup and clean uninstall on both real platforms.
- **M12.3** Connect `src/core/updates.ts` and `ops/release-sign.mjs` to the installer with verified metadata, beta/stable separation, health checks and recovery. Exercise update failures using isolated test keys. Production signing and publishing require separate authorization.
- **M12.4** Complete performance, reliability and release rehearsal. Update `README.md`, `web/docs-content.ts`, desktop, workflow, security and compatibility docs. Include a newcomer guide, CI recipe, capability matrix, migration and recovery guide, screenshots and known limitations.

## Implementation contracts

### Revisions, persistence and migration

Use one engine across all clients. Validate untrusted inputs at runtime before TypeScript narrowing. Keep browser-safe definitions free of Node imports. Prefer focused domain modules with small adapters in the existing HTTP handler and CLI.

| Record | Required identity and contents |
| --- | --- |
| Contract | Project, ID, name, revision, current and optional baseline version pointers, archive state. |
| Version | Project, contract ID, version ID, digest-backed artifact reference, normalized ABI fingerprint, protocol, provenance and creation time. Label edits leave content unchanged. |
| Deployment binding | Existing alias, deployer, constructor arguments, dependencies, artifact ID and validated contract/version pin. Include child registrations and upgrade target artifacts. |
| Scenario revision | Project, stable scenario ID, immutable revision, content digest, stable step IDs and resolved pins. Preserve the existing scenario format version independently. |
| Suite revision | Ordered scenario revisions, variable bindings, typed rows, setup and teardown references, capability requirements, isolation and scheduling policy. |
| Execution plan | Resolved artifact hashes by alias, case, input values, actors, source fixture or checkpoint hash, effective starting clock, backend identity, profile and required controls. Store plan digest before starting. |
| Job and results | Idempotency key, project, pinned plan, revision, per-case states and report IDs, attempt, parent attempt, timestamps, cleanup result and terminal reason. Never persist bearer tokens or signing keys. |
| Comparison | Two immutable report references, policy revision, alias mapping, controlled differences, evidence gaps, deltas and verdict. |
| Bundle | Versioned manifest, content-addressed validated records, replay mode, signer requirements, source failure and disclosed omissions. |

1. Before migration, back up and integrity-check each store. Use an exclusive writer and transactional schema updates. For browser, filesystem and SQLite changes that cannot share one transaction, stage copies, journal progress, publish a single validated project entry last and recover unfinished work on startup.
2. Resolve legacy `artifactId` using the owning project and recorded digest. Preserve deployment aliases and constructor order. Create stable initial versions per distinct legacy artifact. Keep ambiguous or missing references visible as unresolved. Never choose by filename. Validate saved reports without rewriting their evidence.
3. Keep readers for `sorobox` v1 and `sorobox-fixture` v1. Version formats when semantics change. Export a newer project envelope for version pins and suites. Keep existing report-only projects usable. Remap IDs in two passes, verify every reference after remapping and retain the old copy until reopen passes. Reject unknown future versions with recovery guidance. Checkpoint portability requires explicit selection.
4. Test clean install, two consecutive migrations, downgrade refusal, interrupted writes, wrong project, invalid digest, disk full, lock contention, simultaneous tabs, mixed legacy and new revisions, import cancellation, repair and verified backup restore.

### Proposed suite file

This example defines a single scenario entry with two rows. Each reference resolves against a separately pinned local manifest. The scenario defines the named deposit step and the expected balance read. The real reference fixture must add the other three rows and match its actual emitted error codes.

```json
{
  "format": "sorobox-suite",
  "version": 1,
  "id": "deposits",
  "revision": 1,
  "name": "Deposit boundaries",
  "policy": { "isolation": "fresh", "parallelism": 1, "failFast": false },
  "entries": [
    {
      "id": "deposit",
      "scenario": { "id": "deposit-and-read", "revision": 1 },
      "bindings": [
        { "name": "amount", "type": "i128", "stepId": "deposit", "path": ["args", 0] }
      ],
      "cases": [
        {
          "id": "one",
          "values": { "amount": "1" },
          "expect": [
            { "stepId": "deposit", "outcome": "applied" },
            { "stepId": "balance", "outcome": "returned", "equals": { "type": "i128", "value": "99" } }
          ]
        },
        {
          "id": "zero",
          "values": { "amount": "0" },
          "expect": [
            { "stepId": "deposit", "outcome": "rejected", "domain": "contract", "code": 2 },
            { "stepId": "balance", "outcome": "returned", "equals": { "type": "i128", "value": "100" } }
          ]
        }
      ]
    }
  ]
}
```

- Resolve the schema and references before touching a worker. Validate paths against the actual ABI. Limit paths to explicit typed positions and known fields. Disallow prototype keys, arbitrary expressions, scripts, duplicate IDs and cycles. Preserve integer strings exactly. Process dates as explicit UTC timestamps or integer ledger seconds according to their field. No implicit current time in a frozen plan.
- Initial additional limits are 1 MiB per dataset, 1,000 expanded cases per job, 64 columns and 32 KiB per value, subject to tighter existing limits. Validate expansion before allocation, including Cartesian products. Page large lists. Do not post all expanded rows through the small ordinary lab action body. Use a dedicated bounded import path and resolve by stored revision. Test exactly at the limit and one above.
- Expand entries and rows in declaration order. Run setup, body and teardown in one isolated case environment. Use existing negative simulation handling when expecting a rejection. An unexpected success must not commit the negative probe. If a test explicitly requires an applied rejection, demand real receipt support and classify independently. A matched rejection may continue to state assertions. An unexpected rejection blocks dependent steps. Teardown failure alone fails the case and never hides another failure.
- A malformed plan returns validation diagnostics without running. A valid job moves through queued → running → terminal. Support cancellation during setup, body and teardown, bounded cleanup and terminal interrupted status after a crash. Never replay an ambiguous write automatically. Preserve completed case reports on cancellation. An empty selection is a validation error.
- Compare by suite entry ID, case ID, stable step ID and observed occurrence. Use alias and raw key identity for storage. Align legacy evidence only when unambiguous. Sort unordered object keys for canonical serialization, preserve ordered event and argument arrays, hash exact WASM bytes, and use exact integer or rational arithmetic for amounts and budgets. Exclude volatile IDs and wall duration from semantic equality. Do not suppress materially different identities, fees, logs, errors or inputs.

### Proposed local API

Keep `/api/playground` and the existing project-scoped request helpers. Extend `POST /api/playground/lab` using discriminated actions where appropriate. Split large payload handlers alongside `/fixtures`. Reuse existing equivalents rather than adding aliases. All mutations carry an opaque request ID and the expected revision for an existing mutable resource.

| Operation | Inputs | Result |
| --- | --- | --- |
| `planProject`, `planInvocation` | Source selection, selected artifacts, typed setup, target profile | Dependency graph, unresolved fields, readiness and capabilities. |
| `registerVersion`, `setVersionPointer`, `compareAbi` | Contract ID, digest-backed artifact ID or two pinned versions | Resolved reference, new revision or structured compatibility issues. |
| `saveSuite`, `validateSuite`, `startSuite` | Revision, stored dataset, selection and policy | Row diagnostics or a job ID and pinned plan digest. |
| `jobStatus`, `cancelJob`, `retryCases` | Scoped job ID, revision, page or selected cases | Progress, terminal counts, immutable reports or a new attempt. |
| `compareRuns`, `compareVersions` | Report pair or contract, alias, version pair and suite selection | Structured diff or paired jobs with comparability status. |
| `previewEnvironment`, `applyEnvironment`, `branchCheckpoint` | Revision, typed controls or checkpoint, one-use preview for writes | Effective deltas, invalidations, new run ID or precise incompatibility. |
| `previewBundle`, `importBundle`, `exportBundle` | Validated manifest or selection with redaction policy | Import preview, new project or bounded download. No execution on import. |

Enforce server-side ownership, mode, local request checks, body limits and capability requirements on every path. Same request ID and identical payload return the same result within the defined retry window. Different payload with the same ID is a conflict. Use existing `PlaygroundError` with stable code, message, recovery and bounded details including field, case and step where available. Distinguish invalid request, unavailable capability, resource conflict, missing observation, quota and worker failure. Never expose another project's existence. Keep build grants, signing and release operations outside the generic action surface.

### Proposed CLI contract

The following commands are targets for M08–M09. Keep the existing two-file report comparison unambiguous. Use `npm run sorobox -- <args>` after building when the local binary is not installed.

```sh
sorobox init
sorobox build --contract vault
sorobox test
sorobox test --suite authorization --offline
sorobox test --suite deposits --case one --format json --out result.json
sorobox compare --contract vault --versions v1 v2 --suite deposits
sorobox compare baseline-report.json candidate-report.json
sorobox report result.json --format junit --out result.xml
```

- `init` creates a reviewed `sorobox.json` manifest without overwriting files. Record format, version, relative artifact and fixture paths with SHA-256, named contracts and version bindings, scenario and suite paths, backend requirements and policies. Validate resolved paths within the repository. Keep local grants, private credentials and generated outputs outside version control.
- `build` requires explicit local project trust and a reviewed build definition. `test` finds the nearest explicit manifest in the chosen repository, resolves all pinned inputs and defaults to offline. Specify a suite for case selection. Unresolvable or mutable pins, empty selection and public operations fail preflight.
- Version pairs accept unique reviewed labels or immutable IDs and record the resolved digests. Require an unambiguous target alias or explicit `--alias`. Treat metric absence under a required budget as incomplete evidence. Compare exact deltas to thresholds with equality allowed. For baseline zero use an explicit absolute budget or mark a required relative policy unevaluable.
- Machine outputs include format and version, plan hash, profile, policy, cases, verdicts, metric units, error layers and evidence locations. JUnit emits one testcase per case, assertion or policy failures as failure, infrastructure errors as error and unrun cases with a reason. Preserve nonzero job status even when an external reader treats skipped cases as neutral.
- For new execution commands use exit 0 for complete success, 1 for assertion or policy failure, 2 for invalid config or arguments, 3 for missing capability, infrastructure or inconclusive evidence and 130 for user interruption. If multiple outcomes occur, interruption takes precedence, then infrastructure, then failures. Validate before execution. Conversion alone returns success when conversion succeeds and retains the input verdict. Preserve existing command exit contracts.

### Proposed debugging bundle

Use a bounded JSON `sorobox-debug` v1 envelope. Include a manifest with `mode` (replayable, derived or evidence-only), schema and backend requirements, expected failure location, actor requirements, omission list and content references. Hash each record's exact serialized bytes and verify before decoding. The manifest hash covers canonical metadata and ordered references excluding its own hash. A digest detects corruption and does not authenticate a sender. Accept no external URLs, arbitrary paths or native serialized objects. Apply the 32 MiB transfer limit and nested limits even after decoding. Refuse oversize transfers before publishing a partial file. Offer a smaller dependency selection or evidence-only export.

## Verification playbook

These commands exist in the reviewed working tree. Run from the repository root. Use the tool versions pinned in the checkout. Record failures and exit codes individually. Run focused tests after each slice, the affected groups at each milestone and the full matrix at release. Keep public mutations out of automated checks.

### Baseline and ordinary checks

Use a disposable checkout or prepared working directory with the complete source. Install dependencies on a clean machine. Check existing profiles and ensure any generated data directory is reserved for testing. The Playwright configuration currently uses preview on 5189 and disposable Playground on 5192. Leave the personal server on 5191 alone.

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

Build before backend tests because the tests execute compiled files. For Rust or fixture changes run both commands below, verify artifact hashes and document any legitimate drift with source and toolchain evidence.

```sh
cargo test --locked --manifest-path contracts/Cargo.toml
cargo build --locked --release --target wasm32v1-none --manifest-path contracts/Cargo.toml
```

### Private worker, CLI and browser checks

Use the host transport export only on the supported local Linux Docker configuration. Exercise the standard transport separately where available. Set up an isolated temporary path for the signed capture. Keep testnet read-only checks separate from the offline suite.

```sh
export SOROBOX_RELAY_TRANSPORT=host
work=$(mktemp -d)
npm run smoke:playground
npm run smoke:roadmap
node ops/fixture-smoke.mjs
node ops/fixture-smoke.mjs --signed --save-capture "$work/signed.json"
node ops/state-smoke.mjs
node ops/history-smoke.mjs
node ops/ttl-smoke.mjs
node ops/auth-smoke.mjs
node ops/trustless-smoke.mjs
node ops/perf-smoke.mjs
SOROBOX_LIVE_WORKER=1 npm run test:presets
SOROBOX_LIVE_WORKER=1 npx playwright test tests/stage3-live.spec.ts tests/workflow.spec.ts --workers=1
npm run test:compatibility -- --id 01c,04a,07a,07b,07c,07d,07e
npm run test:compatibility -- --concurrency 2
```

```sh
npm run smoke:testnet
node ops/reflector-live-smoke.mjs
SOROBOX_SIGNED_FIXTURE="$work/signed.json" SOROBOX_LIVE_QUOTE=1 npx playwright test --workers=2
```

Retain signed captures only as sanitized test evidence. Confirm zero upstream attempts by instrumenting the offline provider and denying network access during replay. Use real exported files to exercise `run --check`, `capture`, `run --offline`, reviewed signer rebind and `compare`. Add executable tests for every new CLI command and feature. Existing TTL smoke covers arithmetic and history smoke uses synthetic data. Neither closes M07. A nonzero compatibility result stays visible even when a known blocked case is the cause.

### Desktop, update and installer checks

```sh
npm run desktop:install
node --test desktop/backend.test.mjs
npm run desktop:smoke
npm run desktop:package
node ops/update-smoke.mjs
```

Run `node ops/desktop-package-smoke.mjs <actual-generated-archive>` with the local archive path. Add explicit installer checks for each new format. Follow the native Windows checklist. Use disposable signing material only in isolated tests. Verify protected release procedures separately and leave publication to an authorized release action.

### Quality gates across all milestones

- **Visual and accessibility.** Test 1440×900 and 390×844, both themes and keyboard navigation. Exercise `/`, `/demo`, both demo scenarios, `/docs`, `/sandbox`, copied local links, old routes, 404, new-project paths, personal/demo isolation, Files, all new views, dialogs and Settings. Save screenshots, check focus and overflow, and assert no unexpected console errors, page errors or failed requests. Assert intentional failures explicitly.
- **Data safety and isolation.** Cover malicious labels, malformed XDR, oversized inputs, stale revisions, wrong-project IDs, origin and session enforcement, path and symlink containment, IPC sender validation, redaction, atomic import and no automatic execution. Test deletion against dependencies. Confirm no test artifact in the default project.
- **Reliability.** Measure fixed-hardware cold and warm samples, record counts, median and tail, and compare with the baseline. Exercise capacity and one above, repeated start/stop/restore, concurrent jobs, timeouts, cancellation, relay loss, worker crash, insufficient disk, locked SQLite, update interruption and backup corruption. Inventory only owned resources before and after. Never use a broad Docker prune.
- **Evidence.** Store run commands, revisions, source digests, fixture provenance, network mode, OS, backend versions, pass/fail/skip/blocked counts and sanitized output paths. Do not add overlapping test invocations as unique tests. Make a report for every independent gate.

## Release decisions

| Review | Required demonstration | Keep open if |
| --- | --- | --- |
| P0 | Fresh project → real first simulation → two versions → deposit suite → locate, fix and rerun the one regression. Restore old projects. | Missing UI/CLI parity, untested upgrades, unavailable evidence or missing timing results. |
| P1 | Branch and restore across profiles, qualified signer and wallet runs, two genuine historical heights and real TTL boundary cases. | Only metadata, synthetic readers or simulated authorization are available. |
| P2 | Edit Rust → build → pin candidate → fail CI → export → reproduce on an isolated second profile → verify fix. | Either OS build path, hosted execution or cross-profile reproduction lacks evidence. |
| P3 | Verify all eight collections and native install, recovery, rollback and offline operation on both platforms. | Any required package, signer, platform or integration lacks evidence. |
| Original hackathon public gate | An authorized fresh testnet lifecycle, actual hashes, role rejection, unchanged balances and confirmed final payout. | Only prepared transactions, API responses or private fixtures exist. |
| Publish | Explicit maintainer authorization and verified release assets. | Any authorization or protected signing requirement is missing. |

An independently verified subset can be described as a preview with explicit limitations. Report each gate honestly. Continue independent work when a gate remains open.
