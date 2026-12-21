# Testing a contract in SoroBox

The [local guides](http://127.0.0.1:5191/docs) cover the interactive workflow. This checklist describes which evidence to keep when reviewing a contract change. See [CLI, manifest and CI workflow](cli-workflow.md) for pinned suites, regression policies, report conversion, trusted builds and offline debug bundles, and [migration and recovery](migration-recovery.md) for compatibility, SQLite migrations and backups.

## Reproduce a result

1. Start the [private Playground](http://127.0.0.1:5191/sandbox/playground). Choose **Load bundled example** on an empty project to try a captured oracle observation. For your own contract, use **Upload WASM**, or open an existing copy in **Files** and choose **Use as contract**. Compare the SHA-256 digest with the intended build.
2. Choose the environment, actor and contract. Give each deployment a unique alias. Draft a scenario with **Build scenario** before launching a worker, or start one to experiment interactively.
3. Read a baseline. Simulate a change, check the target and arguments, then apply privately and read again. A successful simulation alone leaves the private state unchanged.
4. Test the failure path. Select **Expect a contract rejection**, then simulate the invalid call. Save the expected failure and assert that a subsequent read still returns the baseline. A role check and a wallet signature check answer different questions.
5. Save the ordered steps. Use **Export scenario JSON** to include only the pinned dependencies, the environment snapshot and the saved test. Review the JSON and embedded WASM before sharing or running it. **Import project** restores a separate editable copy.
6. Verify the file on a second checkout with the same tools. After building SoroBox, validate the plan with the Stellar CLI, then replay on a new private worker.

```sh
node dist/cli/main.js run test.sorobox.json --check
node dist/cli/main.js run test.sorobox.json > result.json
```

Check the exit status before consuming the report. A failed step or incomplete cleanup fails the command. Archive the scenario file, SoroBox revision and result together. Relay diagnostics go to stderr during host reads. Worker setup needs Docker and public testnet read access.

For a pinned suite, initialize or review `sorobox.json` (`sorobox-manifest` v1) with relative paths and SHA-256 pins, then run the suite from the repository root:

```sh
node dist/cli/main.js init --root . --name reviewed-change
node dist/cli/main.js test --suite deposits --baseline baseline-report.json --format junit --out result.xml
node dist/cli/main.js compare --contract deposit --versions v1 --versions v2 --suite deposits
node dist/cli/main.js report result.json --format junit --out result.xml
```

The manifest pins contracts, versions, scenarios, suites and fixtures, records `backend.offline` as true by default, and declares regression policy for new failures, changed assertions/outputs/storage/auth and fee/CPU/memory budgets with explicit units. `sorobox test` and version `compare` exit `0` success, `1` assertion/policy failure, `2` invalid config/manifest/args/untrusted input, `3` missing capability/infrastructure/inconclusive/unevaluable evidence and `130` interruption; older commands keep their existing behavior. `sorobox build` requires explicit approval of the reviewed configuration digest before running Cargo and never auto-moves `current` or `baseline` pointers. See [CLI workflow](cli-workflow.md) for the manifest example and policy semantics.

## Interpret the evidence

| Question | Evidence to review | Limit |
| --- | --- | --- |
| Did the expected program run? | Deployment alias, WASM digest and **Verify code identity** | A saved public address alone cannot reproduce deployed state. |
| Did a write change the expected balance? | Storage writes, receipt and two matching reads with the same actor, method and arguments | The resource footprint identifies accessed keys. It does not show before and after values for every key. |
| Who must authorize a call? | Requested authorization entries and nested invocations when provided | Trusted-local execution does not test cryptographic signature enforcement. |
| Did an event fire? | Decoded event topics and data with the original XDR when provided | Optional fields can be absent or truncated. A missing event list is inconclusive. |
| What happens later? | In an interactive session, use **Advance ledger**, inspect **Runtime**, and issue a fresh read | Relative advances replay and invalidate previews. Storage expiry and archival need separate verification. |
| Can someone else repeat it? | Export one scenario or the complete project and replay it from scratch | A view link only selects existing local data. Project exports omit running workers and live ledger state. |

## Verification scope

The [GitHub workflow](../.github/workflows/checks.yml) separates untrusted validation from trusted workers. On pull requests it runs `npm ci`, `npm run check`, `npm run build`, `npm test` (including fixture/collection catalog, manifest/policy/report, suite, debug-bundle, migration and CLI tests), offline CLI smoke (`help`, `init`, `fixture inspect`, `history validate`), desktop backend tests, offline replay smokes and public browser tests with no credentials, Docker workers or public writes. Trusted Docker worker tests, the full compatibility matrix, the read-only Reflector testnet smoke and release signing are gated to `main` pushes or manual dispatch; release signing uses a protected environment and never publishes. Existing action pins are preserved. A hosted GitHub Actions run of this workflow has not yet been verified from this checkout; local checks and YAML validation are not hosted evidence.

To run the broader suite locally, follow the [development checks](../README.md#development-checks). The worker tests use a separate server and disposable projects.

```sh
SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host npx playwright test tests/stage3-live.spec.ts tests/workflow.spec.ts --workers=1
```

Host reads require Linux and a local Docker daemon. Omit the transport override for the Docker relay. The command covers Add + Sum, escrow, the oracle, interactive ledger advances and CLI replay of an exported scenario.


## Protocol 30 verification

Run `npm run setup` after updating from the original worker. The Playground build applies [the worker patch](../ops/fork30/worker.patch) to a clean archive of the pinned source and uses the checked-in lockfile. Stage 1 remains separate.

- Run `npm run smoke:roadmap` to test temporary source signatures, missing signatures, a wrong signer, before and after storage, checkpoint restore and ledger replay. Use actor references for signed runs. A new session has new public addresses. The worker enforces the authenticated source's invocation tree. It does not model account thresholds, transaction admission rules or smart wallet credentials.
- Run `npm run smoke:testnet` to fetch Reflector from testnet, check the code digest and read decimals in a private fork. Testnet must be reachable. Uncached keys are fetched at current values, including after checkpoint restore.
- Run `npm run test:compatibility -- --id 04a,07a,07b,07c,07d,07e` for signed transfers, upgrades, migration and wallet protection checks. The two wallet checks use the same signed scenarios as the OpenZeppelin integration. Verify the missing and invalid credential rejections, the successful transfer, the nested host callback and the two final balances. The V1 operator needs the manager and migrator roles before migrating balances to V2.
- Inspect **State changes** after applying a write. The viewer bounds the report to 128 keys and about 128 KiB of decoded values. Larger entries show SHA-256 digests. A checkpoint retains the worker's cached entries and private changes, clock, receipts, deployments and run steps in memory. Large checkpoints can be refused. Keep up to four at once and export scenarios for longer-term use.
- Use the delete controls on the resource lists to remove saved artifacts, environments, scenarios and reports. Remove dependent records first. Deletion is manual. The project export excludes live workers and checkpoints.

See the [desktop development guide](desktop.md) for the isolated app profile and WSL setup.


## Reproducible debugging workflow · 20 December 2026

1. Pin reviewed inputs in `sorobox.json` (`sorobox-manifest` v1) with relative
   paths and SHA-256 digests for contracts, versions, scenarios, suites and
   fixtures. Use `sorobox init` to create the manifest without overwriting an
   existing file. Run `sorobox test --suite <id> [--case <key>]` to execute the
   pinned suite through clean private states; add `--baseline report.json` to
   evaluate the manifest regression policy (new failures, changed
   assertions/outputs/storage/auth and fee/CPU/memory budgets with explicit
   units). Missing metrics are unevaluable rather than zero.
2. Run a scenario from the UI with capture enabled or use
   `sorobox capture <scenario.json> --out fixture.json` to record validated
   upstream reads, artifacts, setup, scenario, absent keys, TTL metadata and
   ledger range. Mixed-ledger captures expose the range and are not claimed as a
   coherent point in time.
3. Inspect with `sorobox fixture inspect fixture.json`, then replay offline with
   `sorobox run fixture.json --offline`. Offline replay uses an in-process Unix
   socket relay with no upstream URL and fails closed with `OFFLINE_MISS` and
   the affected key for an uncaptured read. Signed fixtures require explicit
   signer rebinding and are marked separately.
4. Save a durable checkpoint at a stable step boundary; branch/restore starts a
   fresh worker, imports and verifies state and clock, and switches only after
   success. Checkpoints live in per-project `sessions.sqlite` (schema v6 with
   immutable scenario revisions); they are local-only and excluded from project
   export, while whole-workspace backups include the SQLite database. Exported
   fixtures and reports remain immutable evidence.
5. Apply private edits only through typed preview/apply controls (contract
   storage, native XLM, SEP-41 token adapter). A durable restore point is saved
   before applying and provenance is local-only.
6. Compare reports by selecting a baseline in the run inspector or running
   `sorobox compare baseline.json branch.json`, or run the same pinned suite
   against two pinned contract versions with
   `sorobox compare --contract <name> --versions <a> --versions <b> --suite <id>`
   (`--alias <alias>` when a scenario has multiple deployments). Convert
   validated `sorobox-report` files with `sorobox report result.json --format
   junit|json|text`; conversion retains the input verdict. Fees and resources are
   labeled simulation estimates; checkpoints, events and storage diffs cite
   measured evidence.
7. Share a failing case with `sorobox bundle export/preview/replay`
   (`sorobox-debug` v1). Bundles redact secrets, URLs and private paths, verify
   every record/manifest hash, never execute on import, and replay offline with
   upstream reads denied. Signed bundles require explicit signer rebinding and
   are labelled derived; evidence-only bundles cannot execute.
8. Trusted local Rust builds (`sorobox build` or desktop folder grants) require
   explicit approval of the reviewed configuration digest, isolate targets,
   report diagnostics and register only changed bytes without moving
   `current`/`baseline` pointers. Folder grants, build and watch IPC stay inside
   the canonical granted root and stop on revocation.
9. Back up a workspace with `sorobox backup create --data <dir> --out <dir>`.
   Backups validate SQLite integrity, file digests, safe paths and atomic
   restore; desktop profiles schedule backups every 6h (and at startup if older
   than 24h), keep 7, and restore only to a new profile by default. Replacing an
   existing profile requires `backup restore --replace` with SoroBox closed.
   See [migration and recovery](migration-recovery.md).
10. Review remaining limits before relying on a run for release decisions:
   01c Fibonacci exceeds the normal host budget. The patched private worker supports
   two-of-two and weighted admission, the two pinned wallet examples and TTL restoration.
   Read the [history guide](connected-history.md) for recent retrieval limits and
   how to pin a trusted archive for older data. For one-shot calls on Linux x64, use
   **Environments → Standalone check** with the pinned Quickstart image.
   Full session replay uses Fork. Public Trustless Work writes remain disabled.
   They require dedicated credentials and approval for every signing and submission.
   The [Linux packages](desktop.md) passed local checks. Native Windows 11 with
   WSL2, an independent Linux installation, production signing, hosted CI and
   an observed five-minute onboarding session still need verification. See
   `docs/implementation-status.md` and [migration and recovery](migration-recovery.md).
