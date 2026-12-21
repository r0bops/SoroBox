# SoroBox Stage 3 validation

## Protocol 30 update · 19 December 2026

The [current verification guide](../developer-workflow.md#protocol-30-verification) covers the new Playground worker. It accepts all 27 pinned fixtures and recognizes all 275 ordinary signatures. The signed token and upgrade exercises now test an incorrect source. The original report below remains a record of the Protocol 25 baseline.

### Verification on the Protocol 30 worker

The [local full report](../../artifacts/compatibility/2026-12-19T16-07-03-135Z-4f68b4/report.md) recorded **404 passes, 39 expected rejections, 3 blocked checks and no unexpected failures**. The totals include interface and cleanup checks. Of 330 runtime checks, 288 passed, 39 rejected as expected and three were blocked. All 27 WASMs were deployment eligible. One contract exposes only a host callback, so 26 artifacts have a selectable method. The full command exits 1 when any required check is blocked. To recreate the report, run `SOROBOX_RELAY_TRANSPORT=host npm run test:compatibility -- --concurrency 2` on Linux after preparing the fixtures.

| Case | Evidence | Limit |
| --- | --- | --- |
| 01c | The actual Fibonacci call returned a host budget error. | It exceeds the normal worker budget. |
| 07d | The smart account deployed with a delegated signer and one context rule. A plain source signer could not spend its 100 units. | The positive multisig policy exercise requires delegated wallet credentials. |
| 07e | The wallet deployed and rejected a transfer lacking wallet authorization. Its balance stayed at 100. | The worker cannot supply the custom credential for a successful host-driven `__check_auth` call. |

The signed V1 token exercise checked the administrator, balance and total supply. After upgrading V1 to V2 in place and calling migrate, the verified code hash changed to V2. The administrator, supply, balance and manager and migrator memberships matched the pre-upgrade observations. The independent signed-worker exercise also rejected a missing envelope signature. It restored an 80-unit branch after testing a 95-unit alternative.

All seven presets ran on private workers. Both TypeScript checks, the production build, 52 backend tests, 40 ordinary browser tests and six worker-enabled browser tests passed. The Linux desktop smoke test restored a signed environment and theme after quitting. Windows launch arguments were tested on Linux. Native Windows testing is pending. The final Docker inventory contained no managed containers or networks.

## Historical baseline

18 December 2026 · Local Linux Docker daemon · Node 24.16.0 · npm 11.13.0 · Stellar CLI 26.1.0 · @stellar/stellar-sdk 17.5.0 · pinned soroban-fork 0.9.5 (`4c42410df21711fb49d7b936e0017b35b3d933f0`) · Protocol 25 host ceiling

## Verification after the implementation review

The verified execution profile remains Protocol 25 with trusted local authorization. All five presets passed on fresh private workers with the saved configuration, including after changing the original environment. After the first full run we added a separate cleanup assertion for every case with persisted worker records. The [latest report](../../artifacts/compatibility/2026-12-18T18-59-10-155Z-e44e1a/report.md) and [machine-readable results](../../artifacts/compatibility/2026-12-18T18-59-10-155Z-e44e1a/report.json) supersede the earlier totals below.

**361 passed · 41 expected rejections · 7 blocked · 0 failed · 0 skipped.** The total includes inspection and cleanup. Excluding those phases, 257 checks passed out of 298, with expected rejections and blocked checks counted separately. All 32 recorded workers reported complete cleanup. No corresponding Docker networks or relay sockets remained and the container inventory matched the starting inventory. All evidence references resolved.

The first open case is `01c`, which exceeded the normal host budget. `07b–07d` require newer execution profiles. `04a`, `07a` and `07e` still need an enforcing authorization backend. These cases prevent a green full compatibility gate.

### What changed

- `src/core/lab.ts` and `web/lab.ts` bind the preview to a deployment handle, actor, code digest and resolved inputs. Editing a nested list, function, actor or target clears confirmation. Applying a preview for token A against token B was rejected. Both balances stayed at zero until a fresh confirmation credited only token A.
- `web/lab-editor.ts` and `src/core/lab.ts` keep the saved environment during edits and replay. Selecting the latest funding and actors requires a reviewed revision. The preset checks changed the original funding to 5 XLM and compared the complete replay snapshot with the saved one.
- `src/core/lab-worker.ts` and `src/core/lab-values.ts` separate code installation from deployment. The worker checks the actual code after a receipt. Contracts returned by a factory become targets after the returned address and digest are verified. The upgrade check reads `get()` on the replacement and rejects the removed `upgrade` method. Reset retains the original deployment plan.
- `web/presets.ts`, `web/token-tools.ts`, `web/typed-editor.ts` and `src/core/token-units.ts` provide unit conversion, recorded balances and ledger-relative approval expiry. Token display precision comes from the initialized contract configuration. Reports retain the raw integer values.
- `ops/fixtures/integrity.mjs` and `expected-interfaces.json` verify pinned bytes, signature sets, callbacks and eligibility before execution. Changing the 01a and Comet pins in a scratch copy caused 01a, 01d and 05a to skip execution with zero worker evidence. Unknown selectors returned an error.
- `ops/prepare-e2e.mjs` recovers interrupted browser sessions before resetting the test database. The live test checks Docker resources by session ID and verifies socket removal. An interrupted CLI rerun during 06e was recovered using its own database. A separate [termination test](../../artifacts/compatibility/2026-12-18T18-59-26-814Z-986a32/report.json) sent SIGTERM after 01a began reading the ledger and confirmed nonzero exit and complete cleanup.
- The local worker source and upstream HEAD both resolved to `4c42410df21711fb49d7b936e0017b35b3d933f0`. The two invocation paths in `src/server/actor.rs` select recording authorization. The browser displays inspection-only signatures for newer WASMs without adding them to the runnable catalog.

### Reproduce the final checks

Use Node 24.16.0 with the prepared fixtures and installed Chromium. The host relay flag below applies to this Linux installation. Reports and screenshots live in the ignored local artifacts directory.

| Command | Observed result |
| --- | --- |
| `npm run fixtures:compatibility -- --offline --no-build` | 27 matching files plus Comet, no missing or mismatched files |
| `npm run check && npm run build && npm test` | Both projects type-checked, production build passed, 34 automated checks passed |
| `SOROBOX_SCREENSHOTS=1 npx playwright test` | 19 browser tests passed, live worker test gated separately |
| `SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host npx playwright test tests/stage3-live.spec.ts` | Passed on real workers, including confirmation, reload, assertion failure and cleanup |
| `SOROBOX_RELAY_TRANSPORT=host node dist/cli/main.js checkpoint1` | All 30 checks passed in [isolated storage](../../.cache/check-stage1-tlANrG/artifacts/checkpoint1/summary.md) |
| `SOROBOX_RELAY_TRANSPORT=host node ops/playground-smoke.mjs` | Passed deployment, isolation, reset, expiry, cancellation and receipt preservation |
| `SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host node ops/presets-smoke.mjs` | All five plans passed. Repeated the expanded Soroswap and Blend cases individually with the same command and the preset ID appended |
| `npm run test:compatibility -- --inspect` | 23 accepted, 203 of 203 ordinary signatures supported, four expected protocol rejections |
| `SOROBOX_RELAY_TRANSPORT=host npm run test:compatibility -- --concurrency 2` | Full report above. The required blocked checks keep the exit code nonzero |

| Preset | Steps | Observed behavior |
| --- | ---: | --- |
| Add + Sum | 3 | Returned 2, 0 and −5 |
| [Two users with a token](../../artifacts/reviews/token-users.png) | 17 | Mint, transfer, rejected excess transfer, allowance, delegated transfer, burn and balance checks |
| [Soroswap](../../artifacts/reviews/soroswap-stack.png) | 14 | Registered the pair, added liquidity, checked reserves and swapped |
| [Blend](../../artifacts/reviews/blend-pool.png) | 9 | Initialized Comet, registered the pool through the factory, read admin and backstop token. Oracle, emitter and the backstop’s factory reference use stand-ins |
| [Upgrade](../../artifacts/reviews/upgrade.png) | 2 | Confirmed replacement code and read the new interface at the same address |

## Starting point (recorded before edits)

- HEAD: `f0d67fd0c2d9e07fa0c656711a4d35c60613642a`
- Dirty paths already present from the supplied landing-page and `/sandbox` routing work: `README.md`, `playwright.config.ts`, `src/core/playground-view.ts`, `vite.config.ts`, `web/index.html`, `web/lab.ts`, `web/main.ts`, `web/playground.ts`, `web/workspace.css`, `web/workspace.ts`. Untracked supplied work: `docs/stage-3/`, `tests/home.spec.ts`, `web/home.css`, `web/home.ts`, `web/sandbox-stack.svg`.
- Pre-existing local reports/history and ignored `artifacts/` data were preserved. The Stage 1 `artifacts/checkpoint1/` reports were not overwritten; the regression run used a scratch checkout and its report was copied under `artifacts/compatibility/checkpoint1-regression-sorobox-checkpoint3-1934671/`.
- The original 27-fixture baseline was reproduced before codec changes with `npm run test:compatibility -- --inspect` (report `artifacts/compatibility/2026-12-18T14-38-23-253Z-cbb73b/report.md`): 27 unique digests, 22 accepted, 20 deployment-eligible, 13 eligible with at least one callable function, 8 eligible with all signatures supported, 100 / 203 supported ordinary signatures.

## Fixture preparation and compatibility runner

Commands added to `package.json`:

```sh
npm run fixtures:compatibility
npm run test:compatibility -- --inspect
npm run test:compatibility -- --round 01
npm run test:compatibility
```

- `ops/fixtures-prepare.mjs` is the CLI-only preparation command. It reads `docs/stage-3/fixtures.json` as data, verifies SHA-256, refuses symlink/root escapes, searches duplicates by digest, builds SB1–SB5 from the locked workspace when needed, and downloads missing pinned external files with HTTPS/redirect/size/time bounds and digest verification before atomic move. It never runs from the browser and never clobbers a mismatched file. Observed: `27 existing · 0 prepared · 0 missing · 0 mismatched · 0 errors · 1 dependency artifact`.
- `docs/stage-3/dependencies.json` records additional test dependency artifacts separately from the original 27-fixture manifest. The Blend Comet LP token v2.0.0 (`sha256 5d721fa580714291f6846fc01738e86d70acb47e449ea75312e272a0f7436dd8`, protocol 20, pinned source commit `c19abee5b9be4f49e0cda9057e87d343e5dcc095`) is verified at `artifacts/dependencies/blend-comet-v2.0.0.wasm`. It is reported separately from the original fixture counts.
- `ops/fixtures-execution.mjs` interprets declarative cases in `ops/fixtures/cases.mjs` through the shared `Lab` / `PlaygroundService` APIs. No production runner code branches on fixture filenames, digests or function names.
- Read-only `--inspect` runs explicitly say they provide no execution evidence. Full runs write `report.json`, `report.md` and sanitized per-check JSON evidence under `artifacts/compatibility/<run-id>/evidence/<ID>/`. Reports exclude keypairs/secrets and local socket details.

## Earlier compatibility run before review fixes (18 December 2026)

Command: `SOROBOX_RELAY_TRANSPORT=host npm run test:compatibility` (Linux host read fallback; no public writes).

- Report Markdown: [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/report.md`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/report.md)
- Report JSON: [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/report.json`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/report.json)
- Check totals: **PASS 358 · EXPECTED_REJECTION 40 · FAIL 0 · BLOCKED 7 · SKIPPED 0**
- The default full command exits nonzero because seven required positive/auth/runtime checks remain BLOCKED (listed below). There were no failed or skipped required assertions in this run.

### Before / after summary

| Measure | Baseline (fixtures.json, f0d67fd) | Observed Stage 3 | Change |
| --- | ---: | ---: | --- |
| Unique digests | 27 | 27 | unchanged |
| Accepted uploads | 22 | 23 | +1: 07e Protocol 23 `Context` built-in resolved from pinned soroban-sdk 25.3.2; `__check_auth` kept as hidden host callback |
| Deployment eligible | 20 | 23 | +3: 05b/05c typed constructors now supported plus 07e |
| Eligible with >=1 callable function | 13 | 22 | +9 |
| Eligible with all ordinary signatures supported | 8 | 22 | +14 |
| Supported ordinary signatures / total | 100 / 203 | 203 / 203 | +103 (all accepted functions supported) |
| Types | scalars only | recursive vectors, maps, options, results, tuples, structs, enums, unions, error enums, bytes, BytesN, Val, built-ins | new codecs validated |

### Per-fixture results and report paths

Every fixture has its own evidence directory under the full report. Individual checks record phase, expected/observed outcome, duration, reason and sanitized evidence reference.

| ID | Accepted | Eligible | Functions | Callable | Protocol | Additional deps | PASS | EXP. REJECTION | BLOCKED | Evidence directory |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: | ---: | --- | --- |
| SB1 | true | true | 3 | 3 | 25 | — | 18 | 0 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/SB1/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/SB1/) |
| SB2 | false | false | 0 | 0 | 28 | — | 4 | 1 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/SB2/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/SB2/) |
| SB3 | true | true | 1 | 1 | 25 | — | 7 | 0 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/SB3/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/SB3/) |
| SB4 | true | true | 2 | 2 | 25 | — | 8 | 2 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/SB4/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/SB4/) |
| SB5 | true | true | 3 | 3 | 25 | — | 18 | 1 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/SB5/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/SB5/) |
| 01a | true | true | 1 | 1 | 22 | — | 7 | 2 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/01a/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/01a/) |
| 01b | true | true | 1 | 1 | 21 | — | 6 | 2 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/01b/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/01b/) |
| 01c | true | true | 1 | 1 | 20 | — | 5 | 0 | main_under_normal_limits | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/01c/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/01c/) |
| 01d | true | true | 1 | 1 | 20 | — | 17 | 6 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/01d/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/01d/) |
| 02a | true | true | 16 | 16 | 20 | — | 23 | 0 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/02a/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/02a/) |
| 02b | true | true | 1 | 1 | 22 | — | 12 | 0 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/02b/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/02b/) |
| 03a | true | true | 11 | 11 | 20 | — | 9 | 10 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/03a/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/03a/) |
| 04a | true | true | 13 | 13 | 20 | — | 28 | 1 | verified_signature_enforcement | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/04a/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/04a/) |
| 05a | true | true | 26 | 26 | 22 | blend-comet | 26 | 0 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/05a/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/05a/) |
| 05b | true | true | 2 | 2 | 22 | — | 12 | 1 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/05b/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/05b/) |
| 05c | true | true | 16 | 16 | 22 | — | 19 | 0 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/05c/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/05c/) |
| 06a | true | true | 20 | 20 | 20 | — | 23 | 0 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06a/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06a/) |
| 06b | true | true | 22 | 22 | 20 | — | 19 | 0 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06b/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06b/) |
| 06c | true | true | 8 | 8 | 21 | — | 14 | 2 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06c/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06c/) |
| 06d | true | true | 12 | 12 | 20 | — | 15 | 2 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06d/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06d/) |
| 06e | true | true | 22 | 22 | 20 | — | 23 | 0 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06e/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06e/) |
| 06f | true | true | 20 | 20 | 20 | — | 25 | 1 | — | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06f/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/06f/) |
| 07a | true | true | 1 | 1 | 22 | — | 7 | 2 | unauthorized_signature_enforcement | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/07a/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/07a/) |
| 07b | false | false | 0 | 0 | 26 | — | 2 | 2 | qualified_protocol26_runtime | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/07b/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/07b/) |
| 07c | false | false | 0 | 0 | 28 | — | 2 | 2 | qualified_protocol28_v1_to_v2_upgrade | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/07c/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/07c/) |
| 07d | false | false | 0 | 0 | 28 | — | 2 | 2 | qualified_protocol28_multisig_account | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/07d/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/07d/) |
| 07e | true | true | 0 | 0 | 23 | — | 7 | 1 | host_driven_check_auth_flow | [`artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/07e/`](../../artifacts/compatibility/2026-12-18T16-05-50-259Z-1d64c4/evidence/07e/) |

### Check classification (observed)

- **Passed positive runtime/UI checks (358)**: inspection, multi-deployment plans (two Add/Sum deployments on one worker), typed values and nested containers, constructor and Uint256-style large integers as canonical decimal strings, private writes with receipts, deterministic failure/rollback, scenario save/edit/replay on fresh workers, reload persistence and stale handles, multi-instance isolation, token transfer/approval/delegation/burn, Blend pool reserve + typed Vec<Request> supply + positions change, Blend factory child and code verification, Blend backstop deposit and balance delta with copied Comet dependency, Soroswap library/router/factory/pair flows (release and optimized), code identity verification after upgrade, and browser UI/JSON/guided editor flows.
- **Expected rejections (40)**: Protocol 28 on Protocol 25; Protocol 26/28 upload rejection; malformed hex/out-of-range values; invalid addresses/deployment aliases; stale/duplicate previews; scenario validation failures; contract error codes mapped to declared enums (e.g. BADNESS 12345, InsufficientLiquidity 302, CreatePairAlreadyExists 203, Unauthorized 1); impossible swap minimum output; overflow/failed writes leave state unchanged.
- **Blocked (7)**:
  - `01c` — `main()` produces concrete runtime failure `HostError: Error(Budget, ExceededLimit)` under normal limits; no Fibonacci value was synthesized or claimed. Evidence in `evidence/01c/`. (Reported as BLOCKED rather than positive void success.)
  - `07b` — Protocol 26 positive runtime/deploy/call blocked: pinned soroban-fork 0.9.5 uses soroban-env-host 25.2.2 (host ceiling Protocol 25); no qualified Protocol 26 runtime in checkout.
  - `07c` — Protocol 28 positive runtime and documented V1→V2 migration blocked for the same host ceiling reason.
  - `07d` — Protocol 28 multisig signer/policy positive flow blocked for the same host ceiling reason.
  - `07e` — host-driven `__check_auth` valid/invalid evidence flow blocked: no enforcing authorization backend or ephemeral credential mechanism; trusted-local backend uses `RecordingInvocationAuthMode::Recording(false)` and cannot prove enforcement. Constructor deployment and 65-byte key validation were exercised; `__check_auth` remains a non-selectable host callback.
  - `04a` — verified signature enforcement blocked on trusted-local backend (Soroswap token calls run; unauthorized cryptographic behavior cannot be proven).
  - `07a` — unauthorized cryptographic signature enforcement blocked; wrong operator argument is rejected by contract code 1 (`Unauthorized`), and authorized operator upgrade with installed compatible code updates active code identity and invalidates previews.
- **Failures**: none (`FAIL=0`).
- **Skipped**: none (`SKIPPED=0`) in the full run.

### Protocol and authorization profile evidence

- Profiles are declared in `src/core/protocol-profiles.ts` and embedded in the compatibility report JSON and `Lab.snapshot().profiles`:
  - Protocol 25 private Fork (qualified): multiple deployments per worker (up to 16), reads, simulator, combined events evidence (events_only), no nested-call trace RPC, trusted-local authorization only.
  - Protocol 26 / 28 inspection-only entries: Stellar CLI can inspect newer metadata safely (see `inspectionOnly` in report rows for 07b/07c/07d and SB2), but deployment remains rejected/excluded from runnable catalog on Protocol 25.
  - Verified-signature authorization profile: unavailable (Recording(false) mocks auth; no signature enforcement).
- Upstream limit recorded: pinned `.cache/soroban-fork` revision `4c42410df21711fb49d7b936e0017b35b3d933f0` / version `0.9.5`, host `soroban-env-host 25.2.2`. No bypass, protocol constant change or fixture metadata rewrite was made to obtain a pass.

### Stage 3 feature notes

- **3.1**: recursive `TypeNode` model with named UDT references scoped per artifact digest; forward-reference validation, cycle guards, depth/node/count limits; codecs for `Vec`, tuples, `Map` (canonical `scvSortedMap` + duplicate-key rejection after encoding), `Option` (explicit absent/present), `Result` (success decodes using T; failures retain raw host vs mapped contract error codes), structs, enums, unions, error enums, `bytes`, exact-length `BytesN`, big integers as decimal strings, and explicit-tag `Val`. Server re-validates every argument and expected value. Cached Stage 2 artifacts are re-inspected on service open and gain newly supported signatures/types (`src/core/migration.test.ts`).
- **3.2**: one worker owns multiple deployments; ordered plan validation (missing dependency, cyclic dependency, deployment ordering, duplicate aliases, actor collisions) runs before worker launch; separate runtime instance IDs, contract IDs, upload receipts, deploy receipts and verified code identities; one-use previews bound to runtime revision/target/actor/method/resolved inputs and invalidated on edits/writes/deployments/reset/expiry; reset/replay on fresh workers re-resolves contract references; stale handles rejected; old reports immutable.
- **3.3**: actor roles are descriptive only; token setup uses the normal deployment/call/receipt path; presets include two-user token flow; native XLM and contract tokens are distinct; deployments expose token/contract addresses; explicit balance reads before/after writes compare state. UI displays raw token units (not a separate scaled amount formatter).
- **3.4**: editable presets in `web/presets.ts`: Add + Sum, two users with a token, Soroswap factory/pair/router, Blend pool setup; default workspace empty. Child contract registration verifies returned address distinctness, `is_pool`, and active code identity via RPC; upgrade path verifies active WASM identity, records history, attempts interface refresh from uploaded digest, and invalidates previews. Blend Comet dependency was sourced/pinned and reported separately; oracle/emitter-specific behaviors outside the exercised paths remain unverified.
- **3.5**: evidence entries include target alias, code digest, actor, resolved args, setup/backend/protocol metadata, timestamps, duration, typed output, simulation fee/ledger/auth/events/resources, write receipt status/hash/ledger/changes, code identity and cleanup. Error domains distinguish input, unsupported signature, protocol mismatch, transport, worker, contract rejection, host error, authorization denial, assertion failure, conflict and unknown write outcome. Diagnostics not supplied by the backend are labeled unavailable; nested-call trace is not supplied.
- **3.6**: Protocol 25 default/rejection tests preserved; inspection-only path returns parsed interfaces without adding them to runnable catalog; Protocol 26/28 positive runtime blocked by pinned host.
- **3.7**: trusted-local mode is explicitly labeled in UI, run metadata and reports; no claim of signature enforcement. Known built-in `Context` resolved only from pinned SDK 25.3.2 semantics for Protocol 23+ and `__check_auth` excluded from callable functions; contract-argument unauthorized checks verified (07a operator error), while true host-driven/signature enforcement remains blocked.

## Earlier regression commands before review fixes

| Command | Observed |
| --- | --- |
| `npm ci` | exit 0 |
| `npm run setup` | exit 0; pinned fork reused at `4c42410df21711fb49d7b936e0017b35b3d933f0`, fixtures rebuilt with unchanged pinned digests, Docker images present |
| `npm run check` | exit 0 (server + web TypeScript) |
| `npm run build` | exit 0 |
| `npm test` | exit 0 · **31 / 31** backend tests pass (includes new typed-values, validation and migration tests) |
| `npm run test:web` | exit 0 after final changes · 19 passed, 1 skipped (the explicit worker-enabled live test is skipped unless `SOROBOX_LIVE_WORKER=1`) |
| `SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host npx playwright test tests/stage3-live.spec.ts` | exit 0 · **1 / 1** passed: real browser upload, Add+Sum two deployments, guided + JSON typed vector simulation (2/0/−5), preset save, fresh-worker replay, reload/new addresses, edited assertion failure explanation + run history |
| `SOROBOX_RELAY_TRANSPORT=host npm run smoke:playground` | exit 0 · **PASS** (two workers isolation, simulation vs apply, reset, expiry, cancellation, balances scenario edit/replay, failed assertion retained receipts/skipped steps); new isolated evidence `artifacts/playground-proof-mbsxS3/` |
| `SOROBOX_RELAY_TRANSPORT=host node dist/cli/main.js checkpoint1` (scratch checkout) | exit 0 · **PASS** all 30 checks; copied report `artifacts/compatibility/checkpoint1-regression-sorobox-checkpoint3-1934671/report.json` |
| `npm run fixtures:compatibility -- --offline` | exit 0 · 27 existing, 0 missing/mismatch, 1 dependency artifact verified |
| `SOROBOX_RELAY_TRANSPORT=host npm run test:compatibility` | exit 1 by contract because of 7 BLOCKED required positive/auth/runtime checks; PASS 358 · EXPECTED_REJECTION 40 · FAIL 0 · BLOCKED 7 · SKIPPED 0 |

## Reproduction: Add + Sum in the normal browser UI

1. Start the worker-enabled local playground: `SOROBOX_RELAY_TRANSPORT=host npm run dev:playground` (omit the prefix for Docker relay egress on a host where Docker read egress works). Open **http://127.0.0.1:5191/sandbox/contracts** and upload `artifacts/testing-rounds/01-Stellar-arithmetic/01a-RUN-rs-soroban-env-example_add_i32.wasm` and `artifacts/testing-rounds/01-Stellar-arithmetic/01d-BLOCKED-rs-soroban-env-example_sum_i32.wasm`.
2. Open **http://127.0.0.1:5191/sandbox/playground**. Create an environment with Alice and 1,000 native test XLM. Add a deployment plan with alias `Add` (01a) and `Sum` (01d), deployer Alice, then click **Start worker** and **Deploy privately**. Both deployment cards show distinct contract IDs, verified code hashes, upload receipts and deploy receipts on one runtime.
3. In **03 · FUNCTION CALL**, choose Deployment `Sum`, Function `sum`, Actor Alice. Set the `add` source to **Contract · Add**. Enter `ints` as a typed `Vec<i32>` using the repeatable list or the per-argument **JSON** view (e.g. `{"type":"Vec<i32>","value":[{"type":"i32","value":"1"},{"type":"i32","value":"-2"},{"type":"i32","value":"3"}]}`).
4. Click **Simulate** for `[1,-2,3]` → 2, `[]` → 0, `[-7,2]` → -5. No receipt is produced; refreshed state reads remain unchanged.
5. To use the saved assertion preset: stop and clean up the interactive worker, return to Playground, choose preset **Add + Sum**, click **Load preset** (or save the manual steps as a scenario), click **Save scenario**, then **Run all** and confirm **Run all privately**. The fresh worker resolves the contract reference to new deployment addresses and records 2, 0, −5. Reload and replay again; old run handles are rejected while earlier reports stay readable.
6. Invalid values (malformed hex, out-of-range integer, stale/unknown deployment reference), duplicate preview submission, reset isolation and cleanup are exercised by `tests/stage3-live.spec.ts`, `tests/playground.spec.ts`, the compatibility cases, and `ops/playground-smoke.mjs`.

## Changed files

- Production/core: `src/backends/fork/private-sandbox.ts`, `src/core/lab-types.ts`, `src/core/lab-values.ts`, `src/core/lab-worker.ts`, `src/core/lab-errors.ts`, `src/core/lab.ts`, `src/core/playground-inspect.ts`, `src/core/playground-spec.ts`, `src/core/playground-store.ts`, `src/core/playground-service.ts`, `src/core/playground-types.ts`, `src/core/playground-view.ts`, `src/core/protocol-profiles.ts`, `src/core/typed-values.ts`, `src/core/typed-values.test.ts`, `src/core/migration.test.ts`, `src/core/lab.test.ts`, `src/core/playground-service.test.ts`, `src/core/playground-spec.test.ts`, `web/lab-controls.ts`, `web/lab-editor.ts`, `web/lab.css`, `web/lab.ts`, `web/presets.ts`, `web/typed-editor.ts`
- Compatibility/ops/data: `ops/fixtures-prepare.mjs`, `ops/fixtures-compatibility.mjs`, `ops/fixtures-execution.mjs`, `ops/fixtures/cases.mjs`, `docs/stage-3/dependencies.json`, `docs/stage-3/validation.md`
- Tests/config: `README.md`, `package.json`, `playwright.config.ts`, `tests/playground.spec.ts`, `tests/stage3-live.spec.ts`
- Pre-existing uncommitted landing/routing work preserved (not reverted).

## Open issues / next unresolved IDs

1. **07b / 07c / 07d (positive runtime paths)** — blocked by the pinned fork host ceiling (Protocol 25; `soroban-env-host 25.2.2`). Next step: qualify and pin a newer private runtime capable of Protocol 26/28, then run deploy/call/V1→V2 migration/multisig proofs with isolation and cleanup checks. Negative Protocol 25 rejections pass.
2. **07e host-driven authorization** — deployment/constructor and 65-byte validation pass; `__check_auth` host callback flow blocked by lack of an enforcing auth backend/credential mechanism.
3. **04a / 07a verified signature enforcement** — trusted-local mode proves explicit contract checks and state behavior, not cryptographic signature enforcement; add a qualified enforcing backend before claiming 3.7 signatures.
4. **01c Fibonacci** — concrete runtime failure `Budget:ExceededLimit` under normal resource limits is recorded; use a separately qualified resource profile only if an actual void-success proof is required.
5. **Backend diagnostics/nested-call trace** — fork RPC returns combined event diagnostics only; nested call tracing and per-diagnostic classification remain unavailable and are labeled as such.
6. **Additional Blend dependency** — Comet LP token pinned separately; oracle/emitter-specific full-protocol workflows beyond the exercised pool reserve/supply/backstop deposit paths remain to be qualified against compatible pinned artifacts.

Next checkpoint task: continue with 07b/07c/07d and verified authorization only after a compatible enforcing runtime is available; otherwise keep them explicitly blocked and re-run the full compatibility report after any runtime change.


## Reproducibility and integration update · 20 December 2026

This update preserves the historical Protocol 25 and Protocol 30 reports above.
Current per-item status and evidence live in
[implementation status](../implementation-status.md).

- **Pinned worker rebuild:** `ops/fork30/worker.patch` and `SHA256SUMS` were
  regenerated and `.cache/fork30/target/debug/soroban-fork` rebuilt. Handshake
  version 2 exposes capabilities; durable checkpoint export/import and private
  ledger entry deletion are added behind `soroboxState`.
- **Compatibility recheck (full matrix):** `SOROBOX_RELAY_TRANSPORT=host node
  ops/fixtures-compatibility.mjs --concurrency 2` recorded **PASS 404 ·
  EXPECTED_REJECTION 39 · BLOCKED 3 · FAIL 0** (exit 1 as required).
  Report: `artifacts/compatibility/2026-12-20T12-04-01-074Z-61b5a6/report.md`.
  Focused run `--id 01c,04a,07a,07b,07c,07d,07e --concurrency 2` recorded
  **PASS 136 · EXPECTED_REJECTION 9 · BLOCKED 3** (report
  `artifacts/compatibility/2026-12-20T11-47-25-893Z-59f672/report.md`).
  `01c` remains `HostError: Error(Budget, ExceededLimit)` under normal limits;
  `07d` and `07e` remain blocked for wallet credentials. All 27 pinned WASMs
  were accepted; 275/275 ordinary signatures were supported. An initial full
  run caught a fresh-replay address regression in `01d`; fresh live runs now
  keep random salts while offline fixtures reuse recorded salts and verify
  contract addresses. The rerun passed `01d` and the full matrix with zero
  unexpected failures.
- **Presets and browser:** all seven presets passed on live private workers
  (`SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host npm run test:presets`,
  exit 0). Public Playwright docs/home/theme tests: 13 passed at 1440 and 390.
- **Reproducible fixture gate:** `node ops/fixture-smoke.mjs` captured the real
  Add+Sum multi-contract scenario, replayed offline in two clean profiles with
  host and docker relay transports, proved zero upstream attempts
  (`upstreamAttempts: 0`, 14 matched reads per replay), matched deterministic
  outputs, and verified precise `OFFLINE_MISS`, corrupt bytes,
  `UNSUPPORTED_FIXTURE_VERSION` and `LEGACY_SCENARIO_NOT_FIXTURE` errors.
  Evidence: latest `artifacts/repro/fixture-smoke-*.json` (final run exit 0; both replays passed with `upstreamAttempts: 0`).
- **State and branching gate:** `ops/state-smoke.mjs` verified live balance 80
  checkpoint, branch to 95, restart, restore 80 into a fresh worker, a second
  branch changed to 60, referenced-checkpoint deletion refusal, native and
  storage overrides with restore points, and a guarded target advance.
- **TTL status:** the pinned host exposes TTL metadata only. Expiry, extension
  and archival restoration remain disabled and are recorded as blocked by
  `ops/ttl-smoke.mjs`; no fidelity is claimed.
- **Reflector live read-only capture:** `ops/reflector-live-smoke.mjs` verified
  pinned contract `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`,
  WASM digest `25fc3060…`, base `Other(USD)`, 14 decimals and
  `lastprice(Other(BTC))` at simulation ledger 6348715 with source timestamp,
  original XDR and provenance; saved capture `contracts/reflector-btc-usd.json`
  remains intact. No transaction was submitted.
- **Trustless Work:** local 7-decimal payout example 10,000,000 → 250,000
  platform + 9,750,000 freelancer is retained; public testnet integration stays
  disabled by default and unverified because credentials, dedicated identities,
  current API/ABI qualification and separate approval are absent.
