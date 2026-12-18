# Stage 3 acceptance tests

Use with the [implementation spec](README.md) and [27-fixture manifest](fixtures.json). The table defines required tests. Outcomes described below are targets unless marked as baseline evidence. Implement them through the same runtime and typed operations as the UI.

## Reconstruct the corpus

1. Read `fixtures.json` as data. Each ID has a canonical relative path, digest, declared protocol, provenance and a historical Stage 2 inspection result. The `RUN`, `INSPECT`, `BLOCKED` and `REJECT` labels embedded in old filenames describe past observations only.
2. Use existing files when their SHA-256 matches. The `artifacts/` directory is ignored by Git. Search for duplicate content by digest inside the artifact root if a canonical copy is missing. Resolve paths safely, refuse symlink escapes and never execute strings from a manifest.
3. Build SB1–SB5 from the locked workspace via `bash ops/setup-fixture.sh` when needed. Report drift if a different toolchain produces different bytes. Keep mismatched artifacts separate, record tool versions and investigate before changing any pinned digest.
4. For a clean checkout, provide an explicit CLI-only preparation command to retrieve missing external files from the listed GitHub sources. Bound downloads, check destinations and redirects, verify size and SHA-256 before moving into the ignored fixture directory, and never clobber a mismatched file. Keep normal tests offline except for the real worker's existing read requirements. Do not run a downloader from the browser.
5. Report missing, different, duplicate and extra artifacts separately. Do not auto-execute unfamiliar uploads. A missing binary cannot count as a successful expected rejection. Keep the original 27-row comparison fixed even when adding extra dependencies.

## Executable checks by ID

Apply means preview, confirm and execute once privately, then record the receipt. Read and simulate never produce applied receipts. All addresses and code IDs come from the current setup. Use the actual parameter names and types from each fixture's verified spec.

| ID | Required check | Pass evidence |
| --- | --- | --- |
| SB1 | Statebox on workers A and B | A starts at 0. Simulate `add(5)` and still read 0. Apply `set(17)` and `add(5)`, read 22. B stays at 0. Reset A to 0. |
| SB2 | Synthetic Protocol 28 Statebox metadata on Protocol 25 | Explicit incompatibility before deployment, no worker launched for this attempt. Keep this as a negative test. It is not evidence of native Protocol 28 support. |
| SB3 | Signed comparison | Compare −2 and 3 separately against 0. Observe false and true. |
| SB4 | Scalar constructor and bytes | Deploy with seed 1. `ping()` returns 1. `echo` round-trips empty bytes and 00ff80. Malformed hex fails locally and on the server. |
| SB5 | Two-actor balances | Initialize Alice with 1,000. Simulate and apply 100 to Bob, read 900/100. Excess transfer rejected with unchanged state. Edit to 250, replay for 750/250. The first report stays unchanged. |
| 01a | Stellar signed Add | `add(2,3)` returns 5. Signed bounds are enforced. Provide its current contract address to 01d. |
| 01b | SDK unsigned Add | `add(9007199254740993,1)` returns exactly 9007199254740994 as a decimal string. Reject negatives and overflow. |
| 01c | Fibonacci fixture | Invoke `main()` with no arguments under normal resource limits. Verify actual void success or report a concrete runtime failure. Never synthesize a Fibonacci number. |
| 01d | Sum with 01a on the same worker | Run the complete [first walkthrough](README.md#first-developer-walkthrough), including reload, stale handles and fresh replay. |
| 02a | Contract storage | Write symbol `score` with value 42, read 42, delete and verify absence. Exercise instance, persistent and temporary storage separately. Confirm reset isolation. |
| 02b | SDK constructor with custom key | Supply a u32 key and i64 value. Test `DataKey` variants Persistent, Temp and Instance. Verify initialized and missing keys against the fixture. Distinguish a present zero from absent. |
| 03a | Error fixture | `divide(2)` returns 5. `divide(0)` rejects. Exercise `err_eek` and check the declared Eek.BADNESS code 12345 when exposed. Test typed errors, generic values, rollback and a mismatched error assertion. Missing codes stay unavailable. |
| 04a | Soroswap token | Initialize Admin, 0 decimals, Test Token, TEST. Mint Alice 1,000. Simulating 100 leaves 1,000/0. Applying yields 900/100. Reject 2,000 and verify both unchanged. Test allowance, delegated transfer and burn with explicit balance checks. |
| 05a | Blend pool | Check a scalar constructor and `get_admin` first. With dependencies, verify `get_config`, add a reserve, exercise typed `Vec<Request>` and verify positions before and after a supported operation. Separate the two results. |
| 05b | Blend factory | Supply `PoolInitMeta` with verified backstop, BLND and installed pool hash. Validate `BytesN<32>` length and create a pool with a fresh salt. Check `is_pool` on the child and a distinct address. |
| 05c | Blend backstop | Resolve token, emitter and factory dependencies. Supply typed `Vec<(address,i128)>`. Check `backstop_token` and a structured balance read. Verify a private deposit and balance delta with a registered pool. |
| 06a | Soroswap router release | Initialize with a compatible factory. Verify `get_factory` and quote behavior. Exercise a two-token path and compare balances across a simulated and applied swap. |
| 06b | Soroswap pair release | Initialize with compatible factory and ordered token addresses. Check reserve tuple and total supply before and after liquidity. |
| 06c | Soroswap library | Verify `quote(10,100,200)` returns 20, observe an invalid-reserve rejection, test token sorting and pair address calculation against a matching deployment. |
| 06d | Optimized factory | Install compatible pair code, initialize with setter and code hash, create the pair and check the address, pair count and duplicate rejection. |
| 06e | Optimized pair | Repeat reserve and liquidity checks against this digest. Confirm the deployed child uses the intended code. |
| 06f | Optimized router | Repeat the router checks with the optimized stack. Verify failure on an impossible minimum output leaves balances unchanged. |
| 07a | OpenZeppelin v0.6.0 upgrade example | Verify the admin constructor. Reject a 31-byte hash. Exercise an authorized upgrade with installed compatible code and verify code identity. Use a separate enforcement test for unauthorized upgrade. |
| 07b | OpenZeppelin upgradeable V1, Protocol 26 | Verify rejection on 25. On a qualified compatible runtime deploy with typed constructor and check initial supply, admin and balances. |
| 07c | OpenZeppelin upgradeable V2, Protocol 28 | Verify rejection on 25. On a qualified compatible runtime test a documented compatible V1→V2 upgrade and migration. Compare supply, balances and roles. Prove compatibility of the selected pair before claiming state continuity. |
| 07d | OpenZeppelin multisig, Protocol 28 | Verify rejection on 25. Check nested signer and policy forms on a qualified runtime. Demonstrate the configured rule succeeding and insufficient signers failing for the same operation. |
| 07e | Demo wallet, Protocol 23 | Reproduce the Stage 2 unresolved `Context` issue. Check 65-byte public-key validation, deploy with test credentials and exercise host-driven authorization with valid and invalid evidence. Invalid attempts leave state unchanged. |

For 05–07, record the real dependencies, their digests and the backend profile. Missing dependencies or incompatible upstream versions must identify a specific failing prerequisite. A fixture-specific branch in the application or a fake second contract is not an acceptable fix.

## Compatibility runner contract

Provide these package scripts as part of the implementation. They are **new deliverables**.

```sh
npm run fixtures:compatibility
npm run test:compatibility -- --inspect
npm run test:compatibility -- --round 01
npm run test:compatibility
```

The first prepares missing pinned files explicitly. Inspection checks inventory and interfaces without Docker. A round limits execution to the requested IDs and dependencies. The default attempts all 27 cases in isolated data directories with bounded concurrency and fresh workers per independent plan. Preserve the original inspection baseline even as support improves.

Write readable progress, a compact Markdown report and machine-readable JSON under `artifacts/compatibility/<run-id>/`. Give the same case IDs and phase names to both reports. Include commit, tool versions, timestamp, evidence paths, backend identity, effective protocol, selected authorization mode, prior baseline, changed counters and cleanup result. Exclude credentials and local socket details.

Each fixture row records identity, digest, protocol, constructor eligibility, signature counts and unsupported reasons, dependencies and a list of checks. Each check records phase, expected outcome, observed result, duration, status, reason and a reference to sanitized evidence. Separate `inspect`, `deploy`, `simulate`, `apply`, `assert`, `replay`, `authorization` and `cleanup`. A phase may be inapplicable to a specific test.

| Status | Meaning |
| --- | --- |
| `PASS` | Actual evidence meets the stated positive assertion. |
| `EXPECTED_REJECTION` | A negative test observed the required failure at the right phase and checked relevant side effects. |
| `FAIL` | Wrong result, regression, wrong rejection, missing required cleanup or broken invariant. |
| `BLOCKED` | Required prerequisite missing or unsupported. Include the cause and next verification step. |
| `SKIPPED` | A prior failure or a deliberately restricted selection prevented the check. Give the reason. |

Report total cases, signature coverage and successful runtime checks separately. A positive test for a newer runtime stays blocked even when its Protocol 25 rejection succeeds. A default full run exits nonzero for any failed, blocked, missing or skipped required assertion. An inspection-only run must explicitly say it provides no execution evidence. Never mark failure-path coverage as positive runtime compatibility.

## Regression and delivery

Use the existing pinned toolchain, including Node 24.16.0, npm 11.13.0, SDK 17.5.0 and the locked fixture build. Check prerequisites before installing. Build before backend tests because they run from `dist/`. Preserve home-page and sandbox tests in the local working tree.

```sh
npm ci
npm run setup
npm run check
npm run build
npm test
npm run test:web
npm run checkpoint1
npm run smoke:playground
```

Run the Stage 1 probe separately, with no active manual or playground workers. Protect existing reports using isolated storage or a scratch checkout containing the changes. On Linux with a local daemon, prefix individual worker commands with `SOROBOX_RELAY_TRANSPORT=host` if Docker testnet reads time out. Keep it opt-in. Never stop user servers or remove unrelated Docker resources to make a test pass.

- Add unit tests for every codec, nested validation and size limits, references, malformed specs, stale previews, wrong target, old persisted records and immutability. Check cached artifacts gain newly supported signatures after migration.
- Add Playwright coverage for guided and JSON input, switching target, review, failure explanations, run history, keyboard operation, both themes, mobile, direct links and read-only modes. Include the real Add + Sum browser flow under an explicit worker-enabled test target.
- Prove two environments can use the same aliases independently, two instances of one digest can hold different state, old previews cannot write after reset, and stopped or interrupted runs cannot leak workers, relays, networks or sockets. Include an assertion failure after a completed write with subsequent steps skipped.
- Record reproduction steps, exact commands, observed outcomes, changed files and remaining failures in `docs/stage-3/validation.md`. Separate synthetic UI tests, actual private calls and externally blocked checks. Include report paths and screenshots for significant UI changes. Provide the user a concise summary and the next unresolved test ID.
