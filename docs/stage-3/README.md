# SoroBox Stage 3 — Test real Soroban contracts together

Implementation specification · 18 December 2026 · [DeepSeek prompt](DEEPSEEK.md) · [Fixture manifest](fixtures.json) · [Acceptance tests](ACCEPTANCE.md)

## The outcome

A developer can import compiled Soroban WASMs, put several deployments in one private environment, choose arguments from generated forms, simulate, confirm private writes, inspect outcomes and replay the same setup on a fresh worker. They can tell what ran, why a call failed and which dependencies are missing. The first proof is **Add + Sum**, followed by contracts from the other six testing rounds.

This assignment gives Stage 3 to contract compatibility before standalone Reflector and Trustless Work integrations. Use [Stage 2 validation](../stage-2-validation.md) as regression evidence. The older roadmap and past milestone review holds are historical context. Keep the Stage 1 manual and automatic flows and the Stage 2 playground usable throughout. Preserve the landing page at `/`, workspace at `/sandbox`, legacy hash redirects and saved records wherever present in the supplied checkout.

**Scope.** Cover every manifest ID through an explicit test, including negative tests. Aim to run every valid contract on a compatible backend. A supported signature, a successful upload and an executed business workflow are three different claims. A blocked positive case remains unfinished. Do not advertise universal compatibility, execute unknown functions automatically or force unsupported modules to run.

## Starting evidence

The checkout was based on `f0d67fd0c2d9e07fa0c656711a4d35c60613642a` with additional uncommitted landing and routing work. Start by recording the actual HEAD and dirty paths. Use the supplied checkout as the source of truth.

| Protocol 25 inspection at handoff | Count |
| --- | ---: |
| Local WASM files including repeated copies | 62 |
| Unique SHA-256 digests | 27 |
| Accepted by the Stage 2 artifact service | 22 |
| Eligible for deployment by static checks | 20 |
| Eligible with at least one supported signature | 13 |
| Eligible with all ordinary signatures supported | 8 |
| Supported ordinary signatures among accepted files | 100 / 203 |

The 27 include five local fixtures and 22 external artifacts. Among the 103 unsupported signatures, 74 have a `Result` return. Several have additional unsupported types. The local file count can change when more proof runs are saved. Compare the same digest set and function names before and after. Report additional artifacts separately.

A direct temporary worker experiment deployed `01a` and `01d` together on Protocol 25. Manually encoded calls returned 2, 0 and −5 for the vectors below. It bypassed the Stage 2 runner. **The production UI, saved scenario and replay path must now produce that evidence.**

## First developer walkthrough

1. Open [Playground](http://127.0.0.1:5191/sandbox#/new/playground). Import `01a` and `01d`. Save a private environment with Alice as deployer and 1,000 native test XLM.
2. Start one worker. Deploy `01a` as **Add**, then `01d` as **Sum** without resetting. Show two distinct contract IDs, one runtime ID and both sets of receipts.
3. Choose `Sum.sum`. For `add` choose **Contracts → Add**. For `ints` enter three signed integers through a repeatable list or the JSON editor. Display the resolved target and values before simulation.
4. Simulate `[1,-2,3]` → `2`, `[]` → `0` and `[-7,2]` → `-5`. There must be no write receipt for simulation. The empty vector alone cannot prove a nested call.
5. Save a scenario asserting the three results. Reload, replay on a fresh worker and check that the addresses resolve to the new deployments. Confirm old handles are rejected and the earlier report remains readable.
6. Exercise invalid and out-of-range entries, an unknown alias, a reference from another worker, a duplicate submission and reset. Verify that failures preserve earlier evidence and that stopping removes only this run's resources.

## Implementation sequence

Deliver each milestone through the existing UI and shared backend. Each checkpoint ends with focused tests, an updated report and a short manual reproduction path. Continue through the sequence in order, advancing independent work if a dependency is blocked. Keep partial work visibly partial.

### 3.0 — Reproducible compatibility baseline

- Implement `npm run test:compatibility` and the report contract in [Acceptance tests](ACCEPTANCE.md). Use a temporary service data directory. Establish the baseline before changing codecs. Identify a fixture by digest, never by the status label in its filename.
- Preserve the current Protocol 25 profile. Record local SDK, CLI, worker revision, effective protocol, OS and Docker prerequisites. Probe support for multiple deployments, reads, diagnostics, new protocol versions and authorization modes with evidence. Mark unsupported capabilities explicitly.
- Keep the regression harness independent from product behavior. Test IDs, example function names and protocol-specific workflows belong in fixtures and declarative presets. The production encoder and UI use the uploaded interface.

### 3.1 — Typed values throughout the application

Start with `Vec<i32>`, then complete the remaining types below. Land the first Add + Sum proof as soon as a second deployment is available in 3.2.

| Change | Required behavior |
| --- | --- |
| Interface model | Retain a recursive, discriminated type description with named type references scoped by artifact digest. Resolve forward references, guard cycles and unknown types, keep documentation and human-readable signatures. Track input, output, constructor and runtime support independently. |
| Collections | Support typed vectors, fixed-arity tuples, maps with typed key/value rows and options with an explicit absent choice. Reject duplicate keys after encoding and apply the SDK's canonical map ordering. Distinguish absent, false, zero, empty lists, void and missing evidence. |
| Bytes and numbers | Support variable bytes and exact-length `BytesN` with explicit hex input. Validate before conversion. Keep big integers as canonical decimal strings across JS, JSON, SQLite, assertions and reports. Reject unsafe numeric literals, overflow, malformed hex and wrong lengths. |
| Structured values | Render structs by field, enums by declared discriminant and unions by case and payload. Resolve nested values, including `Vec<(address,i128)>`, `Vec<Request>` and `Map<address,Val>`. Require explicit type tags for generic `Val`. Only accept safe supported variants. |
| Results and errors | Decode successful `Result<T,E>` calls using the actual returned value and T, including void and tuples. Capture contract errors from failure evidence and map numeric codes to E where verified. Keep raw host errors distinct. Test actual SDK and worker behavior before choosing a wire representation. |
| Editors | Generate accessible controls with add, remove, reorder, actor and contract pickers. Provide an advanced JSON view of the same typed value. Explain the expected shape, preserve valid edits when switching views and report errors at paths such as `requests[1].amount`. Accept only bounded input and apply the same validation on the server. |

Example value for the typed editor and transport. Keep the existing scalar representation readable. An equivalent versioned shape is acceptable.

```json
{
  "target": { "deploymentRef": "sum" },
  "fn": "sum",
  "actor": "Alice",
  "args": [
    { "deploymentRef": "add" },
    { "type": "Vec<i32>", "value": [
      { "type": "i32", "value": "1" },
      { "type": "i32", "value": "-2" },
      { "type": "i32", "value": "3" }
    ] }
  ]
}
```

Use stable IDs behind the displayed aliases. Resolve every type against the stored spec on the server. Enforce size, nesting, field, count and total-node limits before allocating large structures. Support constructors, interactive calls, scenario steps, prior outputs, assertions, receipts and JSON round trips. Use structural equality for composites and ordered comparisons only for appropriate types. Disable unsupported cases with precise reasons.

### 3.2 — One environment, multiple deployments

- Separate saved configuration, disposable runtime, uploaded code, deployed instance and scenario target. One runtime owns one private worker and many deployments. Support two instances of the same WASM, each with an independent alias, identity, storage and constructor.
- Represent setup as ordered operations including code installation, instance deployment and initialization. Bind aliases to stable plan IDs and bind live handles to runtime generation, instance ID and digest. Expose verified code hashes separately from contract addresses. Use typed references for actors, deployment addresses, hashes and prior outputs. Re-resolve nested references on each replay.
- Show the current environment, actors, deployment list, selected target and available methods together. Allow adding a deployment to a running environment. Review constructor, deployer, digest, backend and expected dependency order. Do not require copying an address. Preserve the single-contract shortcut.
- Resolve and validate the target and immutable arguments before every invocation. Reject dangling references, identity collisions, uninitialized dependencies and cross-runtime handles. Serialize operations per worker. Bind one-use previews to runtime revision, target, actor, method and fully resolved inputs. Invalidate after any relevant edit, write, deployment, upgrade, reset or expiry.
- Reset confirms state loss, retires the old generation and repeats the saved setup. Manual and automatic replays start fresh. A failed deployment must leave earlier deployment evidence visible. Stop on scenario failure, identify skipped steps and never replay a write with an uncertain outcome.

**Pass the first walkthrough here.** Verify it in the browser and through the shared runner. Never use browser-side arithmetic as execution evidence.

### 3.3 — Actors and assets

- Extend the existing actor editor with named roles, native funding, actor selection and balances. Roles are descriptive. Contract and runtime authorization decide access. Preserve exact stroops and the existing worker resource limits.
- Add reusable token setup using `04a`. Allow multiple instances with different admins, names, symbols, decimal precision and initial distributions. Offer mint, burn, transfer, approve, allowance and balance operations when supported by the selected interface. Use the same simulation, confirmation, execution and receipt path as a normal call.
- Keep native XLM and contract tokens distinct. Display raw units alongside display amounts, enforce decimal precision, show the token address, and compare explicit before/after balance reads. Keep actor names, addresses and starting allocations in replayable setup.

### 3.4 — Dependency plans, upgrades and reusable presets

- Validate deployment order before starting a worker. List missing dependencies and distinguish code upload from instance creation. Detect cycles. Where contracts genuinely require each other's addresses, use a verified backend address prediction mechanism or staged initialization. Never invent a predicted ID.
- Provide editable presets for Add + Sum, two users with a token, a Soroswap factory/pair/router and a Blend pool setup. Keep the default workspace empty. Each preset declares the exact digests, actors, dependencies, init steps, required capabilities and expected reads. Validate release compatibility rather than mixing optimized and release builds blindly.
- Register a child created by a contract only after verifying its returned address and code identity in the current worker. An upgrade requires review of old and new hashes, an actual receipt, verification of active code, interface refresh and invalidation of stale previews. Preserve historical versions and test the documented migration path where available.
- For missing Blend dependencies, establish which compatible oracle, emitter, token, backstop or other contracts are required by that release. Source and pin compatible artifacts where available. A deliberately controlled test double is allowed for a separately labeled fixture run. A placeholder address proves only the specific calls that actually succeeded. Never count such runs as end-to-end protocol evidence.

### 3.5 — Evidence and debugging

Each action needs a developer-readable result and expandable technical evidence. Include target, code digest, actor, resolved arguments, setup version, backend and protocol, timestamps, duration, typed output, simulation ledger and fee estimate, write status and receipt, and cleanup. Show diagnostics, events, authorization entries, nested calls and resource measurements only when supplied by the backend. Label missing evidence unavailable. Distinguish explicit read comparisons from complete state diffs.

Separate input errors, unsupported signatures, missing dependencies, protocol mismatch, transport problems, worker failures, contract rejection, authorization denial, failed assertions and unknown write outcomes. Use structured error domains and codes when available. Never infer insufficient funds from a generic `InvalidAction`. Expected-error assertions must distinguish a specific contract error from an infrastructure failure. Explain what to inspect next and retain earlier receipts after a failure.

### 3.6 — Protocol compatibility

Separate safe interface inspection from deployment permission. Preserve the existing Protocol 25 default and its rejection tests. Offer a distinct inspection-only result for newer WASMs when the tooling can parse them safely. Keep it out of the runnable catalog until compatible.

Investigate pinned private runtimes capable of running the actual Protocol 26 and 28 binaries. Implement and qualify available profiles with runtime evidence, including the worker's reported effective protocol, installation, deployment, calls, isolation and cleanup. Keep existing isolation controls per profile. Never bypass preflight, change fixture metadata to obtain a pass or raise a constant without a compatible host. Record the exact upstream or toolchain gap if unavailable. A rebuild for an older SDK is a distinct artifact with a distinct digest.

### 3.7 — Verified authorization

Keep trusted simulation available and visibly labeled. Add a separate qualified mode for signature checks, multiple signers, smart account authorization and rejected operations. Use only ephemeral, sandbox-owned test identities. Keep secrets out of inputs, browser state, exports, process arguments and logs. Validate an authorized call and a matched unauthorized call with unchanged protected state on rejection. Verify against a backend that actually enforces the intended rules. A trusted actor selection cannot satisfy this milestone.

Investigate the missing `Context` declaration in `07e` against the exact SDK and contract interface. Resolve a known built-in only with verified version-specific semantics. Preserve rejection of genuinely undefined user types. Treat `__check_auth` as a host callback, never an ordinary user-selectable method. Exercise the account through a protected operation. If the required backend or credential mechanism is unavailable, expose the limitation and keep the positive requirement open.

## Code ownership and migration

| Existing area | Where to start |
| --- | --- |
| Inspection and catalog | `src/core/playground-{types,inspect,spec,store,service}.ts`. Re-derive capability flags and type trees from verified bytes when versioning old normalized specs. Preserve content-addressed deduplication. |
| Typed calls and plans | `src/core/lab-{types,values}.ts`, `lab.ts`, `lab-store.ts`. Adapt the current single setup and deployment into a one-item plan. Use transactional, versioned SQLite migrations. Preserve original completed reports and execution-time evidence. |
| Private execution | `src/core/lab-worker.ts`, `src/backends/fork/{worker,private-sandbox,host-reads,relay-server}.ts`. Reuse the SDK, funding, bounded RPC calls and exact owner-scoped cleanup. |
| API and UI | `src/core/playground-view.ts`, `vite.config.ts`, `web/{workspace,playground,lab,lab-controls,lab-editor}.ts` and associated CSS. Extend the existing typed action API and TypeScript DOM UI. Keep both layouts, mobile navigation and both themes. |
| Regression tests | `ops/playground-smoke.mjs`, `src/core/*.test.ts`, `tests/*.spec.ts`, `contracts/` and `ops/setup-fixture.sh`. Keep browser calculations separate from worker evidence. |

## Non-negotiable operating boundaries

- Preserve loopback-only operation, host/origin/session checks, bounded requests, the 1 MiB WASM limit and sanitized text. Keep ordinary dev and preview read-only for playground actions. Stage 1 retains its own API and fixed request policy.
- Execute WASM only in an isolated private worker. Maintain unprivileged execution, memory and CPU limits, deadlines, no published worker ports, restricted read relays and the Linux opt-in host fallback. No public transaction submission, account credentials, user-provided host paths, arbitrary RPC destinations, Docker options or raw transaction execution.
- Maintain four active workers at most, the 15-minute idle timeout, 10 actors and 50 scenario steps unless a measured, documented need changes a limit. Handle startup failure, cancellation, refresh, expiry, service interruption and scoped cleanup. Do not touch unrelated containers, user reports or other sessions.
- Use temporary, isolated databases and test data. Keep third-party WASMs, generated reports and private data out of Git. Editing the test corpus, faking receipts, hiding unsupported methods or relaxing assertions to increase coverage invalidates the result.

See [acceptance tests and delivery requirements](ACCEPTANCE.md) for the release decision.
