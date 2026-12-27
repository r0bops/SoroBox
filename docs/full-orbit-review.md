# Full Orbit local review

This review covers the changes since `aa484df`. It includes the existing local work on Docker relay isolation, worker recovery, setup dependencies and Windows test preparation. The judge workflow and Compose support build on that work.

## December 27 testnet proof

The [failed transaction](https://stellar.expert/explorer/testnet/tx/d568c20f4d1a1c97d31274be0cc7893e4fe1753f9103520a8f0095cb16aff282) called `deposit_min` on the existing SoroBox test vault. The deployed WASM has no such method. Stellar returned `FAILED` with a trapped invocation at ledger 6,477,629. The candidate implements the missing method behind the `min-shares` feature. The model tracks test balances and shares.

The official [fixture](../web/public/failed-tx.sorobox.json) uses **previous ledger 6,477,628**. The original failed without writes. The candidate returned 100 shares for a 100-unit deposit with a minimum of one. The comparison records an extra 151,645 CPU instructions, 74,633 bytes of memory, two ledger changes and one changed storage entry. A separate import through the local UI after the history window showed **Captured at reproduction** at ledger 6,477,702. The official export retains the earlier state.

The export omits unrelated ledger-close metadata from both latest-ledger and ledger-page reads. Replay of the smaller fixture produced the same transaction, prior state, budgets, events and storage results. Its canonical digest is `e58bb54f675842779bbf531ed23b20054e70e64efd6e409a7eba4aa295a2c353`.

## What was verified on Linux

- Build, TypeScript checks, 206 backend and fixture tests, 11 desktop backend tests and 20 Playwright checks in the home, hosted and regression suites passed. The UI was inspected at 1440×900 and 390×844. The local browser replay, download and reopening used real workers.
- All 13 presets passed after switching the smoke test to the pinned catalog. The 07d and 07e checks returned 76 passes and three expected rejections. An additional private candidate check rejected minimums of zero and 101 for a 100-unit deposit, confirmed unchanged shares, then accepted a minimum of 100.
- The strict judge command and CLI offline run reproduced both versions with zero upstream requests. The private boundary fixture also replayed offline. The deployment dry run checked the exact candidate with no signing key and returned `submitted: false`.
- The earlier Compose checks covered a clean build, an empty project, a private StateBox deployment and cleanup. Those checks used the earlier private fixture. The December 27 testnet fixture was verified using the local source installation.

## Changed files

| File | Change |
| --- | --- |
| `contracts/vault/Cargo.toml`, `contracts/vault/src/lib.rs`, `contracts/wasm/sorobox_vault_min.wasm` | Add the optional minimum-share check, event and reproducible candidate build. |
| `ops/presets-smoke.mjs` | Require the pinned path and digest for bundled contracts. |
| `src/core/regression-errors.ts`, `src/core/regression-errors.test.ts`, `src/core/testnet-import.ts` | Report local validation, worker and RPC failures without disclosing raw responses. |
| `fixtures/private-deposit.sorobox.json` | Retain the private balance-boundary regression for offline verification. |
| `docs/security-review.md`, `docs/product-roadmap/progress.md` | Distinguish older host limitations from verified wallet and multisig behavior. |
| `docs/pitch/SoroBox-pitch.pptx`, `docs/pitch/recording-guide.html`, `docs/pitch/SoroBox-demo.mp4` | Present the public failure and actual private replay with timed cues and a captioned screen recording. |
| `.github/actions/setup-worker/action.yml` | Install and check the native D-Bus and udev dependencies for Stellar CLI. |
| `.github/workflows/checks.yml` | Run recorded verification and strict replay in their respective jobs, exercise the Docker relay and build the Windows test dependencies. |
| `.dockerignore` | Limit the build context to source and fixture inputs and exclude local credentials and build outputs. |
| `Dockerfile` | Install Node, Rust, the WASM target, native packages, Docker client and digest-checked Stellar CLI. Build the workers, fixtures and app without a daemon. |
| `docker-compose.yml` | Publish loopback port 5191, mount the Docker socket and preserve project data in a named volume. |
| `ops/compose-runtime.mjs` | Discover the daemon's volume path, stage worker files, prepare images and drop process privileges while retaining Docker access. |
| `ops/compose-server.mjs` | Serve the built app, project APIs and routes and close projects on shutdown. |
| `src/core/local-api.ts` | Accept the configured Compose gateway with the existing host and origin checks. |
| `src/core/local-api.test.ts` | Verify gateway, foreign peer and origin restrictions. |
| `src/backends/fork/worker.ts` | Translate sibling mounts, create per-relay outbound bridges and remove managed networks. |
| `src/core/checkpoint1.ts` | Use the managed relay default and report network cleanup. |
| `src/core/lab-worker.ts` | Let Playground workers use the managed bridge unless explicitly overridden. |
| `src/core/lab-recovery.ts` | Recognize owned outbound networks and verify Compose mounts during recovery. |
| `src/core/lab-recovery.test.ts` | Cover recovery ownership and network safeguards. |
| `ops/playground-smoke.mjs` | Inspect worker and relay network membership and bridge MTU. |
| `ops/fork30/worker.patch` | Return measured CPU and memory costs for failed simulations when available. |
| `ops/fork30/SHA256SUMS` | Pin the updated worker patch. |
| `src/core/fixture.ts` | Share bounded input checks, observation validation, read capture and indexing between fixtures and comparisons. |
| `src/cli/main.ts` | Route proof creation and the separate opt-in deployment command. |
| `src/cli/roadmap.ts` | Explain capture, offline replay, inspection and deployment in CLI help. |
| `src/cli/regression.ts` | Read the candidate with a byte limit and create a new regression file without overwriting existing evidence. |
| `src/cli/run.ts` | Support regression inspection, validation and offline execution with JSON output. |
| `src/cli/testnet-deploy.ts` | Check exact candidate bytes, rerun the proof, isolate explicit testnet submission and verify the returned executable. |
| `src/cli/testnet-deploy.test.ts` | Exercise dry-run, mismatch, CI, credential and code-confirmation guards with injected adapters. |
| `src/core/playground-view.ts` | Accept bounded regression imports through a dedicated same-origin session route. |
| `src/core/tx-import.ts` | Check testnet status, operation result, hash and invocation and remove envelope signatures. |
| `src/core/tx-import.test.ts` | Test source envelope identity, signature removal, unsupported operations and unsuccessful lookups. |
| `src/core/regression.ts` | Capture state, select supported recent history, run isolated comparisons and verify exported results. |
| `src/core/compareVersions.test.ts` | Check outcome and balance invariants, altered evidence, missing Docker and strict exit behavior. |
| `src/core/lab.ts` | Implement the private comparison action with worker limits and shutdown coordination. |
| `src/core/lab-types.ts` | Add the regression payload to the lab response. |
| `package.json` | Register the judge command. |
| `ops/judge-demo.mjs` | Verify pinned evidence, detect worker availability, run strict replay and print the diff. |
| `ops/orbit-original.patch` | Recreate the original full-balance rejection in a scratch copy of the deposit contract. |
| `ops/record-regression.mjs` | Record the private boundary case from an original WASM and the offline deposit project. |
| `web/public/failed-tx.sorobox.json` | Include the failed testnet receipt, unsigned invocation, previous ledger, both WASMs, reads, events and expected results. |
| `web/index.html` | Update the site metadata. |
| `web/home.ts` | Present the Full Orbit pitch, direct call to action, feature cards and replay constraints. |
| `web/home.css` | Fit the longer headline and three actions across desktop and mobile. |
| `web/routes.ts` | Translate the failed-transaction link into sandbox navigation state. |
| `web/workspace.ts` | Open the walkthrough from Overview or the landing page link. |
| `web/lab-controls.ts` | Send the selected file to the session-protected replay endpoint. |
| `web/regression.ts` | Render the failure, storage comparison and export steps. Support saved and uploaded candidates, replay and reopening files. |
| `web/regression.css` | Style the entry button, dialog, result cards and comparison table. |
| `tests/home.spec.ts` | Check the new headline, feature cards and destination. |
| `tests/regression.spec.ts` | Exercise session and digest checks, mobile private execution, reopening a download and missing-walkthrough recovery. |
| `tests/hosted.spec.ts` | Check the browser-only walkthrough, mobile layout, export and reopening. |
| `web/docs-content.ts` | Explain Compose, regression replay and relay timeout recovery in the in-app guides. |
| `docs/cli-workflow.md` | Document structured CLI replay, exit behavior and separate deployment safeguards. |
| `docs/desktop.md` | Document the managed network default and desktop fallback. |
| `README.md` | Provide three judge paths, expected results, testnet proof, date disclosure, limitations and a manual deployment option. |
| `docs/full-orbit-review.md` | Record the file inventory, local verification and approval boundaries. |

## Approval boundaries

The previous push to `main` at `e4d09af` triggered [GitHub Actions](https://github.com/r0bops/SoroBox/actions/runs/52180102127). Desktop packaging and the Windows launcher passed. The worker job hit the outdated preset allowlist. The revised check has passed locally. Windows 11 and WSL2 still need native acceptance testing.

One deliberately failed vault invocation was submitted to testnet. The candidate passed privately. A public deployment and passing call require separate approval. Pushing the new commits and publishing `v0.2.0-beta.1` also require confirmation. The current public desktop download remains `v0.1.0-beta.1`.
