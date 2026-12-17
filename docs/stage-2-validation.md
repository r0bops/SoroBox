# Stage 2 validation · Private smart contract playground

17 December 2026 · Local Linux Docker daemon · Node 24.16.0 · Protocol 25

The playground implements milestones 2.1 through 2.5 in the [implementation brief](stage-2-smart-contract-playground.md). See the [quick start](../README.md#stage-2--smart-contract-playground) for setup and a first Statebox session.

| Implementation | Commit |
| --- | --- |
| WASM upload and interface discovery | `746b7d8` |
| Binary validation, stored file integrity, interface details and cross-origin reattachment | `7f44328` |
| Balance contract and build | `84414a4` |
| Deployment, typed calls, actor setup, saved scenarios and cleanup | `8f58cdf` |
| Real worker smoke test | `de19a85` |
| Playground UI, scenario editor and browser coverage | `39f6dbb` |

## Reproduce the checks

Install the [prerequisites](../README.md#sandbox-backend--checkpoint-1). Stop other test sessions before the Stage 1 regression. Use these commands from the repository root.

```sh
npm ci
npm run setup
npm run check
npm run build
npm test
npx playwright install chromium
npx playwright test
SOROBOX_RELAY_TRANSPORT=host npm run checkpoint1
SOROBOX_RELAY_TRANSPORT=host npm run smoke:playground
```

The last two commands use the Linux fallback for testnet read timeouts on this machine. Omit the prefix for Docker relay egress. The worker has no published port. No public transactions are submitted.

- Both TypeScript projects and the production build passed. All 26 backend tests and all 14 Chromium tests passed. Browser coverage includes uploading and reopening contracts, digest verification, editing a private plan and wiring a typed reference. These automated UI cases do not need a live Fork worker.
- A separate Chromium session used a real worker with isolated data. It deployed Statebox, reconnected after refresh, read 0, simulated and confirmed `set(17)`, then read 17 and displayed the prior value. It saved the calls and replayed them on a fresh worker. The light theme at mobile width had no horizontal page overflow.
- The Stage 1 CLI passed 30 checks. This regression used an isolated working directory with its own report, preserving the workspace’s current Stage 1 evidence.
- The playground smoke command prints a new `artifacts/playground-proof-*/` directory. Each contains its own `sessions.sqlite`. All nine runs in the final smoke test recorded complete cleanup, including an intentionally failed assertion.

## Results by milestone

| Milestone | Expected | Observed |
| --- | --- | --- |
| 2.1 | Preserve valid interfaces and block incompatible or damaged modules | Statebox and `is_above` reopened. Protocol 28, malformed code and excessive bodies were rejected. Reopening a damaged stored file disabled use. |
| 2.2 | Distinct workers, fresh state on reset and no stale deployment access | Two Statebox workers received distinct IDs. Reset returned the first to 0 and the old handle failed. The scalar constructor fixture returned 1 from `ping()`. |
| 2.3 | Simulations leave state unchanged | Fresh `get()` returned 0. `add(5)` returned 5 without a receipt, then `get()` still returned 0. The signed comparison fixture returned false and true for −2 and 3 against 0. |
| 2.4 | Only confirmed writes change private state | The `set(17)` preview returned void and left 0. Applying returned a receipt and the next read was 17. Previewing `add(5)` returned 22 and left 17. Applying produced a receipt and 22. The second worker stayed at 0. Reused and stale previews failed. |
| 2.5 | Replay edited transfers independently and preserve history | Manual replay yielded 900 and 100. After reopening the session database and editing the transfer to 250, automatic replay yielded 750 and 250. The first report was byte-for-byte unchanged when serialized. |

Stopping during startup and advancing the inactivity clock past 15 minutes both resulted in cleanup. An additional recovery check ended a separate test process with a live worker and reopened the same data directory. The abandoned run was marked interrupted and cleanup completed. After testing, the following checks returned no Stage 2 resources or relay sockets.

```sh
docker ps -aq --filter label=sorobox.checkpoint=2
docker network ls -q --filter label=sorobox.checkpoint=2
find /tmp -maxdepth 1 -name 'sorobox-reads-*'
```

## Transfer walkthrough

1. Upload `artifacts/playground/balances.wasm`. Create an environment with Alice and Bob and positive native XLM balances. Select Alice as deployer and choose **Build scenario**.
2. Use the argument source menus to select actor addresses. Add **Apply privately** for `initialize(Alice, 1000)`. Add **Simulate** for `transfer(Alice, Bob, 100)`.
3. Add two **Assert on read** steps. Expect `balance(Alice)` to equal 1000 and `balance(Bob)` to equal 0.
4. Add **Apply privately** for the same transfer. Assert the balances are 900 and 100.
5. Simulate a transfer of 2000 with **Contract rejection** as the expected outcome. Assert both balances again. Use the earlier balance outputs as references to check they remain unchanged.
6. Save and run one step at a time. Reopen the saved scenario, change both 100-unit transfers to 250, update the expected balances to 750 and 250 and save. Choose **Run all**. Compare both reports in run history.
7. To see failure handling, change the first balance expectation to 5 and rerun. The initial write receipt remains visible, the failed assertion shows the observed value and subsequent steps are skipped.

## Limits

Fork uses trusted local authorization and cannot establish signature enforcement. A rejection expectation checks a simulation rejection without matching a particular contract error code. State comparisons use explicit read calls. Full state diffs and event history are unavailable. Each worker deploys one selected artifact. Unsupported complex inputs remain disabled. Reflector and public signing are outside Stage 2.
