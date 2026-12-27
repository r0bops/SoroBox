# Full Orbit local review

This review covers the changes since `aa484df`. It includes the existing local work on Docker relay isolation, worker recovery, setup dependencies and Windows test preparation. The judge workflow and Compose support build on that work.

## What was verified on Linux

- The production build and TypeScript checks passed. All 202 backend and fixture tests and 11 desktop backend tests passed. Browser checks covered the landing page, hosted export, docs, local replay, mobile layout and recovery from a missing walkthrough.
- Both 1440×900 and 390×844 layouts displayed the walkthrough. The downloaded JSON matched the checked-in evidence. The local form rejected a successful transaction hash.
- A clean source archive passed recorded verification without installing packages and built the Docker image with cached layers. The Compose app served an empty project, started a live Protocol 30 worker, deployed StateBox privately and removed the worker.
- The judge command replayed the two WASMs using both Compose and the source installation. Both recorded zero upstream requests. Contract error #3 preserved the account's 100 units. The fix transferred all 100 to the vault. Missing Docker produced a labeled recording in default mode and a nonzero exit in strict mode.
- A local rehearsal supplied a synthetic failed invocation while reading real testnet vault state. It exercised both current capture and recent reconstruction. The three public vault hashes in the README resolved to successful calls. A real failed public transaction remains unverified.

## End-to-end follow-up

The browser and CLI now reopen the same exported regression. The local form can use a previously saved candidate. A deployment dry run verified the exact candidate against two disposable workers without credentials and returned `submitted: false`. Test doubles exercised the submission adapter and code-confirmation failure. A public deployment, a failed public transaction and native Windows acceptance remain unverified.

The rehearsal used a synthetic failed operation receipt for a missing method and read the deployed vault from testnet. Both the recent-ledger and reproduction-time exports replayed with zero upstream attempts. The Compose app also opened a historical rehearsal export larger than the ordinary action limit, with zero browser errors and no artifacts added to the default project. The synthetic receipts are test inputs only and are excluded from the repository.

## Changed files

| File | Change |
| --- | --- |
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
| `web/public/failed-tx.sorobox.json` | Include the unsigned private call, both WASMs, captured reads, expected results and digest. |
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

Pushing to `main` would trigger remote checks including the Windows runner. Broadcasting one deliberately failing testnet invocation requires separate approval and a configured testnet identity. Neither action was taken. The optional deployment adapter ran in verification-only mode. No public write was attempted.
