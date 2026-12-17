# SoroBox Stage 2 — Smart Contract Playground

> Historical document. See the [Stage 2.1–2.5 validation report](stage-2-validation.md) for the current behavior, implementation commits and reproduction steps.

**Implementation brief for DeepSeek** · 17 December 2026 · [SoroBox repository](https://github.com/r0bops/SoroBox)

## Start here

> Work in the supplied SoroBox checkout as the implementation engineer. **Implement Stage 2.1 first.** Read this file, inspect the current code and Git status, and follow any applicable repository instructions. Keep unrelated edits intact. Make the feature usable through the existing web app, write tests, run them and report evidence. Finish 2.1 and stop for the owner's review before starting 2.2. Use the same process for each subsequent milestone. Report a concrete blocker if a required test cannot run. Never substitute a mock result for an execution result.

**Source baseline.** Use local `main` at `ecd5c9731eb3d0731cf9e07ac496ec2909cad254` or a descendant with manual Stage 1 and its step guides. The remote may be behind. Check for `src/core/manual-stage1.ts` and the **New manual run** flow in `web/stage1.ts`. If they are missing, obtain the current checkout before integrating changes. The separate `mockup` branch is visual reference only.

**Product decision.** Stage 1 remains the private execution regression suite. Stage 2 lets developers test their own compiled Soroban contracts. Stage 3 will use the resulting capabilities for Reflector. This order supersedes older instructions to start Reflector immediately after Checkpoint 1. Leave Reflector, Trustless Work, public submissions and signing out of Stage 2.

## What the developer should be able to do

Open **Contracts**, upload a compatible WASM, inspect its interface, choose a private environment and an actor, deploy, then call any supported function with typed arguments. Try a change with **Simulate**, inspect the result, deliberately **Apply privately**, and verify the saved state with another call. Reset and repeat from a clean worker. Save the sequence for a later run.

The first end-to-end proof uses the existing Statebox contract. A second, independently compiled contract with different function names and types must work through the same path. No function-name switches, hard-coded Statebox forms or browser arithmetic may stand in for WASM execution.

## Where to work

| Existing files | What to reuse or change |
| --- | --- |
| `web/workspace.ts`, `web/ui.ts`, `web/artifacts.ts`, `web/storage.ts` | Existing TypeScript DOM UI, dialogs, navigation, file picker and drag-and-drop. The catalog currently saves metadata in browser storage. Export names alone cannot describe arguments and returns. |
| `web/scenarios.ts`, `web/results.ts` | Existing calculations run in JavaScript. Keep them clearly labeled and separate from private execution and its history. |
| `web/stage1.ts`, `web/stage1-console.ts`, `web/stage1.css` | Follow the manual controls, explanations, live logs and result hierarchy. Preserve the existing Stage 1 workflow. |
| `vite.config.ts`, `src/core/stage1-view.ts`, `src/core/manual-stage1.ts` | Study loopback checks, run identity, timeout and stale-action handling. Keep the fixed Stage 1 API intact. Add a distinct, opt-in playground API. |
| `src/core/artifacts.ts`, `src/core/checkpoint1.ts` | Reuse the 1 MiB limit, server-side inspection, protocol compatibility checks and tested deployment lifecycle. Extract shared logic where needed. |
| `src/backends/fork/private-sandbox.ts`, `worker.ts`, `relay-server.ts`, `host-reads.ts` in the same directory | Existing private worker, funding, deployment, typed invocation, simulation, apply, receipts, restricted reads and cleanup. Keep RPC details behind the adapter. |
| `contracts/statebox/src/lib.rs`, `ops/`, `tests/` | Existing Rust fixture, setup scripts, Stage 1 tests and Playwright flows. Add separate fixtures and tests for the playground. |

Keep the current Vite and TypeScript architecture, Node 24.16.0, npm 11.13.0, Stellar SDK 17.5.0 and pinned Soroban Fork 0.9.5. Use the existing Rust workspace and locked build for test contracts. Preserve Workbench, Desktop, light and dark modes, responsive layouts and the empty workspace. Do not prepopulate user data.

## 2.1 · Upload and discover functions

**Deliver this milestone first.** A developer can save an actual compiled file, reopen its verified interface after restarting the server and identify which functions the playground can support. No deployment or worker startup is needed here.

1. Add an explicit local playground mode. Suggested entry point is `npm run dev:playground` on a free loopback port, for example 5191. Document the actual URL. Keep ordinary dev and preview usable without Docker. Preserve metadata inspection when the playground is unavailable.
2. Keep **Choose file** and drag-and-drop. Explain where the file will be saved. On explicit save, send the original bytes to the local service. Limit the stream to 1,048,576 bytes even when the length is missing. Use a generated temporary path, compute SHA-256 server-side, inspect the bytes and clean temporary files on every exit. Never accept a filesystem path from the client.
3. Validate the module and Soroban interface version. Decode the embedded `contractspecv0` entries with the pinned SDK's XDR/spec facilities or a bounded local Stellar CLI adapter. Do not instantiate the uploaded module in the browser or server. Use the contract spec for callable functions, ordered arguments, output types, documentation, constructor and referenced type definitions. Treat all names and documentation as untrusted text.
4. Store validated bytes by digest outside the web root and persist the normalized spec and metadata using `node:sqlite` with versioned migrations. Deduplicate identical content. Display file name, byte size, digest, required protocol, backend ceiling, compatibility and signatures. A legacy browser record should offer **Reattach WASM** and verify the digest. A public address alone cannot supply a local artifact.
5. Distinguish **Ready for deployment**, **Unsupported protocol**, **Invalid artifact** and **Unsupported signature**. Protocol 25 is the current ceiling. Show both versions and a rebuild suggestion for Protocol 28. Handle missing or malformed metadata/spec, conflicting entries and unreasonable nesting or counts. Bound parser time and output. An unsupported argument type disables that call with a reason. A required unsupported constructor blocks deployment. Passing inspection does not prove runtime compatibility.
6. Show a searchable function list with expandable parameter and return details. Keep constructors separate from ordinary methods. Expose only working actions. During 2.1, explain that execution arrives in the next milestones.

**Fixture setup.** With the pinned Rust and Stellar tools installed, run `bash ops/setup-fixture.sh` from the project root to generate `artifacts/checkpoint1/sorobox_statebox.wasm` and `sorobox_statebox_protocol28.wasm` without starting Docker. Compare the UI against this independent check.

```sh
stellar contract info interface --wasm artifacts/checkpoint1/sorobox_statebox.wasm
```

Add a small second test fixture to the Rust workspace, for example `is_above(value: i64, limit: i64) → bool`. Commit its source, lockfile changes and reproducible build steps. Use it again in 2.3 to verify that `is_above(-2, 0)` returns the boolean `false` and `is_above(3, 0)` returns `true`.

**Acceptance evidence.** Import the compiled Statebox fixture and show `get() → u64`, `set(value: u64) → void` and `add(delta: u64) → u64`. The Rust `Env` parameter is implicit. Reload and restart, then verify the digest, bytes and signatures. Import a different contract and verify its own interface. Test duplicate uploads, same filename with different bytes, stale metadata, malformed WASM, missing spec, oversized input, unsupported types and the Protocol 28 fixture. Verify rejection leaves no executable record or temporary file. Prove Stage 1 and read-only preview still work.

## 2.2 · Create, deploy and reset a private environment

- In **Environments**, create a named configuration. Show the runtime ID, backend, effective protocol, trusted local authorization, expiry and status. A saved configuration can outlive a disposable worker. Reconnect to the same live session after a page refresh.
- Start a fresh worker with the existing isolation controls. Generate a sandbox-only default actor and fund it privately. Show the selected actor and initial native XLM balance. Add editable multi-actor setup in 2.5.
- From **Contracts**, select the environment and review the digest, actor and any supported constructor arguments. Check compatibility against the actual worker. Invoke the adapter to upload and deploy. The current helper has no constructor inputs. Support no-constructor contracts first and explicitly block unsupported constructors until verified.
- Return the observed contract ID and private upload and deployment receipts. Bind the deployment to its runtime generation and artifact digest. Keep the worker alive for interactive calls. **Reset** must confirm state loss, remove the worker, start a fresh one and replay the selected setup. **Stop & clean up** ends the session.

**Pass when** two independent environments can deploy the same file and have distinct worker identities. Refresh preserves a live deployment. A reset invalidates old handles even if a deterministic contract ID repeats. Failure, cancellation, expiry and stop leave no owned containers, networks or relay sockets behind.

## 2.3 · Simulate typed calls

Generate inputs from the verified function signature. Start with `bool`, `address`, `symbol`, `string`, `u32`, `i32`, `u64`, `i64`, `u128` and `i128`, plus void returns. Validate order, count, declared types, bounds and address format on the server. Preserve integers as canonical decimal strings and convert with `BigInt`. Use JSON booleans for booleans. Reject fractional numbers, overflow, unsigned negatives and unknown types. Show unsupported complex signatures explicitly.

**Simulate** invokes the deployed code on the selected private worker without applying it. Show the actor, function, resolved inputs, typed result or error, duration and any available ledger, minimum resource fee estimate, authorization and diagnostic counts. Distinguish void, an absent result and failure. Display missing evidence as unavailable. A simulation has no applied transaction receipt.

**Pass when** a fresh Statebox reads 0, a simulation of `add(5)` returns 5, and a subsequent `get()` still returns 0. Test zero arguments, exact large integers, invalid input, a contract error and a second contract. Show execution results from Fork and verify no apply call occurred.

## 2.4 · Apply privately and inspect changes

Keep **Simulate** and **Apply privately** separate. Before applying, review the environment, actor, deployment, function and exact arguments. Invalidate the preview when inputs, actor, deployment or runtime state change. Require a successful matching simulation, or perform a fresh simulation and show it before confirmation. Serialize operations per runtime. Never automatically retry a write with an uncertain outcome.

After confirmation, execute once through the private adapter. Display the real receipt, status, typed return, available ledger and sanitized logs. Explain that only this sandbox changes. Let the user choose explicit read calls such as `get()` or `balance(address)` for before-and-after comparisons. The pinned backend lacks full state diffs and event history. Never invent either.

**Pass when** the actual outputs follow this sequence on one private worker. Worker B must stay at 0 throughout.

| Action on A | Expected call result | Next read on A |
| --- | --- | --- |
| Deploy and read | 0 | 0 |
| Simulate `set(17)` | void | 0 |
| Apply `set(17)` | void and private receipt | 17 |
| Simulate `add(5)` | 22 | 17 |
| Apply `add(5)` | 22 and private receipt | 22 |
| Reset and redeploy | Fresh deployment | 0 |

Also verify double-clicks cannot apply twice, stale requests are rejected and a failed action preserves the evidence of earlier successful writes.

## 2.5 · Actors, balances and reusable scenarios

- Add named sandbox actors with public addresses and editable initial native XLM balances. Keep signing material out of browser storage, logs and reports. Handle stroops exactly. Native funding and contract token balances are distinct. Trusted Fork calls cannot prove signature enforcement.
- Build a versioned scenario from ordered setup, deploy, simulate, apply, read and assertion steps. Reference earlier outputs by step ID. Save the setup, artifact hashes, actors, typed inputs and assertions. Offer manual stepping and **Run all** with a clear review of private writes.
- Run each replay on a fresh worker. Store immutable resolved inputs, step results, failures, skipped steps and receipts separately from editable drafts. Show which writes completed before a failure. Keep prior reports when parameters change.

**Pass when** two actors execute a private balance-transfer fixture. Initialize token balances to Alice 1,000 and Bob 0. Simulating a transfer of 100 leaves those values unchanged. Applying it yields 900 and 100. An excessive transfer fails without changing balances. Restart the app, edit the amount to 250 and rerun from the saved setup. Verify 750 and 250, while the earlier report still shows 900 and 100. Use a locally compiled test contract with explicit balance reads.

## Interaction and API requirements

Use the existing **Contracts**, **Environments**, **Actors & variables**, **Scenarios** and run history surfaces. In the call view keep the active environment, actor, contract ID and private execution label visible. Explain each field in plain language. Give each manual step a short purpose, **What to expect**, measured output and expandable logs. Browsing a step never executes it. Distinguish estimates, expectations and observed results. Preserve valid user inputs on errors and give a concrete recovery action. Use keyboard-accessible controls and text alongside status colors.

The following local API is a proposed starting point. Keep equivalent names if the existing architecture already provides them. Implement only the routes needed for the current milestone.

| Milestone | Suggested route under `/api/playground` | Behavior |
| --- | --- | --- |
| 2.1 | `POST /artifacts`, `GET /artifacts`, `GET /artifacts/:id` | Upload bounded binary WASM, list saved artifacts and inspect a verified spec. |
| 2.2 | `POST /sessions`, `GET /sessions/:id`, `POST /sessions/:id/deploy` | Start, reconnect and deploy by saved artifact ID. |
| 2.2 | `POST /sessions/:id/reset`, `DELETE /sessions/:id` | Rebuild or stop the owned runtime. |
| 2.3–2.4 | `POST /sessions/:id/simulate`, `POST /sessions/:id/apply` | Validate a typed call, simulate or commit privately. |
| 2.5 | `POST /scenarios`, `POST /scenarios/:id/runs`, `GET /runs/:id` | Save a revision, replay and inspect immutable evidence. |

Example simulation body with illustrative server-issued IDs

```json
{
  "generation": 1,
  "deploymentId": "dep_example",
  "actorId": "actor_example",
  "function": "add",
  "args": [{ "type": "u64", "value": "5" }]
}
```

For apply, bind a one-use confirmation to the successful simulation, exact call and runtime revision. Use a request ID for duplicate detection. Return structured errors with a stable code, operation, safe message and recovery hint. Keep raw exceptions and local paths out of the browser.

## Boundaries and failure handling

- Keep the server loopback-only. Validate the host, origin and session for mutations. Use an explicit anti-CSRF mechanism and bounded content types and bodies. Keep Vite filesystem access narrow. Ordinary preview must reject playground mutations. Never relax Stage 1's empty-request policy to accept uploads.
- Resolve IDs within the local workspace. Recheck the stored digest, deployment ownership, runtime generation, actor and spec before execution. Never accept shell commands, host paths, arbitrary RPC URLs, Docker arguments, raw transactions or unrestricted worker methods from the browser.
- Execute uploaded contract code only in the private worker. Preserve restricted egress, no published worker ports, unprivileged runtime, resource limits, deadlines and separate read relays. Keep host-assisted reads opt-in. Public testnet reads may be required at startup. Never broadcast transactions or request private keys.
- Show a 15-minute inactivity deadline for interactive sessions, following Stage 1. Polling must not extend it. Clean up on expiry, failed startup and cancellation. On restart reconcile only this app's owned resources and mark abandoned runs interrupted. Prevent one session's cleanup from affecting Stage 1 or another session. Report cleanup failures explicitly.

## Verification and handoff

Use the repository's pinned tools. Check prerequisites before running setup. Build before the backend tests because they run from `dist/`.

```sh
npm ci
npm run check
npm run build
npm test
npm run test:web
```

For real worker evidence use `npm run setup` when needed, then `npm run checkpoint1` as a separate regression check. Do not overlap it with interactive runs. The existing manual Stage 1 server starts with `npm run dev:stage1` on port 5190. On Linux with a local Docker daemon, `SOROBOX_RELAY_TRANSPORT=host` is the existing fallback for Docker testnet read timeouts. Do not change it globally. Add and document a separate repeatable playground smoke test as execution becomes available.

For each milestone deliver the runnable changes, focused tests, updated setup instructions and a short validation report. Include the commit, commands, expected versus observed results, cleanup evidence where applicable, limitations and exact steps for the owner to reproduce. Separate mocked UI tests from real worker runs. Mark unavailable checks as blocked. Use focused commits with descriptive subjects and bodies. Leave unrelated work and published history intact. Do not push or publish without the owner's instruction.

**First review target:** demonstrate 2.1 by uploading two different WASMs, reopening their typed interfaces after a restart and showing why an incompatible artifact is blocked. Stop there for review.
