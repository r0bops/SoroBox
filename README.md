# SoroBox
SoroBox is a no-code blockchain sandbox for Stellar that enables developers to create isolated environments, combine real protocols, simulate market conditions, and test complex smart contract interactions without risking real assets.

**Stage 3** · [Test a smart contract locally](#smart-contract-playground) or review the [compatibility results and limits](docs/stage-3/validation.md).

See the [security review and testing limits](docs/security-review.md) before evaluating contract authorization.

## Protocol Lab web app

Use Node `24.16.0` and npm `11.13.0`. The web app works without Docker or a Kite account.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite for the home page. Choose **Open sandbox** or visit `/sandbox` directly. Previous `/#/new/…` links open the same section under `/sandbox`. The workspace starts empty. Choose Workbench or Desktop in the workspace menu, switch themes with the sun and moon control, or press **Ctrl/⌘ K** to find tools and saved records.

Contracts, public references, actors, variables, environment configurations, scenario drafts and the latest 50 calculation results belong to the current browser and origin. In ordinary dev/preview only browser WASM metadata is retained. The opt-in playground server stores verified WASM, private environments, scenarios and run reports locally on disk. Use public addresses only. Browser scenarios are local calculations. They do not deploy contracts or submit transactions.

### Test Stage 1

Select **Test private sandbox** on Overview or **Stage 1 tests** in navigation. The standard dev and preview servers display recorded evidence from the latest CLI run. **Refresh** picks up a new report. If a run fails, **Review last pass** opens the previous successful report when available.

To run the existing Checkpoint 1 probe from the browser, install the [sandbox prerequisites](#sandbox-backend--checkpoint-1) and run `npm run setup` once. Then start the local testing server.

```sh
npm run dev:stage1
```

Open [Stage 1 tests](http://127.0.0.1:5190/sandbox#/new/stage1). Keep the server running until cleanup finishes. Refreshing the page reconnects to a running test. Run one probe at a time, including terminal runs.

- **New manual run** starts with no checks, receipts or workers. Choose two positive whole numbers whose sum fits in an unsigned 64-bit integer. Select **Create manual run**, then **Run 01 · Preflight**. Each numbered Run button executes one step. The inspector stays on the result while you decide when to continue. Selecting a row or **View next** only changes the view.
- **Stop & clean up** ends a paused run without replacing the saved report. **Close results** returns to the report. The server automatically stops and cleans up after 15 minutes at any pause. Closing the tab leaves the run available until then.
- **Run Stage 1**, **Run again** or **Run automatically** runs all nine steps using `set(42)` and `add(8)` after you confirm **Start test**. Select **Follow live** to return to the active step.

| Step | What to check in a manual run with 17 and 5 |
| --- | --- |
| 01 Preflight | The runtime, SDK, fork and both contract fixtures match the expected versions. |
| 02 Start workers | A and B have separate containers, relays and internal networks. |
| 03 Deploy Statebox | Each worker returns private upload and deployment receipts. |
| 04 Simulate a write | A reads 0 before and after simulating `set(17)`. |
| 05 Apply two writes | A reads 17 after `set(17)` and 22 after `add(5)`. |
| 06 Compare workers | A reads 22 and B still reads 0. |
| 07 Reset worker A | The replacement worker starts at 0 and cannot find the old receipt. |
| 08 Check isolation | The incompatible fixture is rejected, outbound access is restricted and the private write is absent from public testnet. |
| 09 Clean up | The test removes its workers and networks and checks cleanup after a deliberately failed startup. |

The probe uses the fixed Statebox fixtures and disposable Docker workers with trusted local authorization. Public testnet access is read-only. Uploaded files, workspace records and browser scenarios stay separate. The test server accepts no browser-supplied commands, addresses or contracts.

**Test logs** follows the current run. Scroll up to pause automatic scrolling. **Issues only** filters for warnings and errors, and **Copy logs** copies the visible entries with the run ID and UTC timestamps. The panel displays local time. Older checks without a recorded time show a dash. Relay retries appear during startup. Expected relay denials in the isolation test are informational. The console shows up to 500 entries and omits raw request bodies, machine paths and upstream addresses.

Reports are local to this machine in `artifacts/checkpoint1/`. Each pass or failure updates `report.json` and `summary.md`. Successful runs also update `last-passed.json`. If startup stalls, check the server terminal and the worker's `relay.jsonl` under `runs/`. By default the Docker relay needs outbound HTTPS access to Stellar testnet.

#### Docker connection timeouts

If both relays report `UND_ERR_CONNECT_TIMEOUT` on `getLatestLedger` while the host can reach Stellar testnet, Linux users with a local Docker daemon can opt into host-assisted reads. Start the dashboard with this command after stopping any existing server on port 5190.

```sh
SOROBOX_RELAY_TRANSPORT=host npm run dev:stage1
```

For a terminal run, use `SOROBOX_RELAY_TRANSPORT=host npm run checkpoint1`. The worker and relay containers stay on their internal networks. Only the relays mount a temporary Unix socket. The host repeats the same four-method read policy and connects over HTTPS to the default Stellar testnet RPC. This mode rejects custom RPC destinations. The socket closes at teardown. Omit the environment variable to use direct Docker egress again.

### Smart Contract Playground

Use the [Checkpoint 1 prerequisites](#sandbox-backend--checkpoint-1). Run these commands from the repository root. Setup builds the pinned Fork binary, web app and [four example contracts](contracts/README.md).

```sh
npm ci
npm run setup
npm run dev:playground
```

Open the [Playground](http://127.0.0.1:5191/sandbox#/new/playground). Docker and Stellar testnet read access are needed when starting a worker. If Docker reads time out on Linux with a local daemon, start the server with `SOROBOX_RELAY_TRANSPORT=host npm run dev:playground`. The relay uses the host for permitted reads. All deployments and writes stay inside your private worker.

1. Choose **Upload WASM**, select `artifacts/checkpoint1/sorobox_statebox.wasm` and save it. You can also drop a file into [Contracts](http://127.0.0.1:5191/sandbox#/new/contracts). Review the digest and function signatures, then choose **Open in playground**.
2. Choose **New environment**. Name the environment and give each sandbox actor a positive starting XLM balance. Select the contract and deployer. Choose **Start worker**, review the setup, then **Deploy privately**.
3. **Read** `get()` to see 0. **Simulate** `add(5)` to see 5. Read `get()` again to verify the value is still 0. Each new call invalidates the last preview.
4. Simulate `set(17)`. Its return type is `void`. Choose **Apply privately**, review the exact call and confirm once. Read `get()` to see 17. Inspect the receipt, previous read and **Test logs**. If the write outcome is uncertain, read the state before trying another write.
5. **Save as scenario** copies the calls into an editable draft. **Build scenario** starts a blank one. Use matching earlier outputs as inputs or expected values. Save and replay step by step or choose **Run all**. Each replay uses a fresh worker. Run history keeps the original setup, arguments, results and receipts.
6. **Reset** replaces the worker and repeats deployment if previously deployed. **Stop & clean up** ends a session. Refreshing reconnects while the worker is alive. Sessions expire after 15 minutes of inactivity. The server allows four live workers, ten actors per environment and 50 steps per scenario.

For the two-actor exercise, upload `artifacts/playground/balances.wasm`. Follow the [transfer walkthrough](docs/stage-2-validation.md#transfer-walkthrough). Native XLM funding is separate from the contract’s test units. Fork uses trusted local authorization. These runs cannot demonstrate signature enforcement. Use public addresses and test data only.

#### Stage 3 multi-contract scenarios

Use `npm run fixtures:compatibility -- --offline --no-build` to check local files. To retrieve missing examples, run `npm run fixtures:compatibility`. The CLI verifies downloaded files against the [pinned manifest](docs/stage-3/fixtures.json). The Blend preset also needs the [Comet dependency](docs/stage-3/dependencies.json).

1. Upload the WASMs in **Contracts**, open **Playground** and create an environment. Choose a preset to see its requirements. **Load preset** creates a dedicated environment with test actors. Review the deployment order and edit steps before saving.
2. Start with **Add + Sum** using 01a and 01d. The Sum call refers to the new Add instance by alias. Replay the three vector assertions on a fresh worker. Try changing the expected result to see where execution stops.
3. **Two users with a token** uses 04a. Edit initialization, mint amounts and transfer recipients. Amount fields show raw units alongside the configured precision. Approval expiry uses a ledger offset. Read balances before and after writes for comparison.
4. **Soroswap** uses 04a, 06d, 06e and 06f. **Blend** uses 04a, 05a, 05b, 05c and Comet. The factories create the pair and pool respectively. SoroBox verifies the returned address against the installed digest before exposing the child. Blend uses stand-ins for the oracle, emitter and backstop’s factory reference.
5. **Verify a private upgrade** uses 07a and SB1. Review both hashes. The new interface becomes active on the original address after receipt and code verification. Reset starts with the original code.

You can also add **Install code only** to a manual setup. For an address-returning method, choose the installed child digest and an alias before simulating. For an upgrade, choose the new digest. Any edit requires a fresh simulation before confirmation. Replay retains the saved actor list, roles and funding until you explicitly use the latest environment in a revision.

#### Storage and compatibility

- The service validates WASM up to 1 MiB, checks its Soroban metadata and spec, and stores verified bytes by SHA-256. The backend supports up to Protocol 25. Newer contracts can be inspected without adding them to the runnable catalog. Unsupported signatures have an explanation in Contracts. Inspection alone cannot prove that deployment will work.
- **Reattach WASM** matches a browser record by digest. Re-upload an older saved artifact to refresh its interface if a supported constructor is still marked unsupported. Public address references cannot supply WASM.
- The default data directory is `artifacts/playground/` with `playground.sqlite`, `wasm/` and `sessions.sqlite`. Override it with `SOROBOX_PLAYGROUND_DATA`. Temporary inspection files use the system temporary directory or `SOROBOX_PLAYGROUND_TMP`. Saved inputs and reports remain on disk after the disposable worker ends.
- Ordinary `npm run dev` and `npm run preview` retain the browser-only workflow and block playground mutations. For WASM inspection alone, build the fixtures with `bash ops/setup-fixture.sh` and run `npm run dev:playground`. No worker starts until requested.

### Development checks

- `npm run test:presets` checks all five editable presets. Set `SOROBOX_LIVE_WORKER=1` to execute them on real private workers.
- `npm run test:compatibility -- --inspect` checks the pinned interfaces. Run `npm run test:compatibility` for the full suite or append `-- --id 01d` for a single execution case. The full command exits nonzero while required checks are blocked. Reports go to `artifacts/compatibility/`.

- `npm run smoke:playground` exercises real workers after setup. It uses a fresh evidence directory. On Linux the same optional `SOROBOX_RELAY_TRANSPORT=host` prefix applies.
- `npm run build` compiles the CLI and builds the web app into `dist/web`. Use `npm run preview` to serve the build.
- `npm run check` checks both TypeScript projects. Run `npm test` after building to exercise the CLI.
- `npx playwright install chromium` installs the browser for `npm run test:web`. Set `CHROMIUM_PATH` to use a locally installed browser instead.

The app shell and empty states live in `web/workspace.ts` and `web/workspace.css`. The populated prototype is on the separate `mockup` branch. Its records use a separate browser storage namespace. Third-party font and icon notices are in `web/public/licenses/`.

## Sandbox backend · Checkpoint 1

The repository now contains the first runnable vertical slice: a pinned Soroban Fork worker supervisor, Docker isolation, a read-only relay, a Protocol 25 state fixture, and a CLI acceptance probe. See the [Checkpoint 1 report](docs/checkpoint-1-report.md) and [validation log](docs/checkpoint-1-validation.md).

Prerequisites: Node `24.16.0`, Rust/Cargo `1.95.0`, Stellar CLI `26.1.0`, Docker, and network access to GitHub, crates.io/npm, and public Stellar testnet RPC.

```sh
npm ci
npm run build
bash ops/setup-fork.sh
bash ops/setup-fixture.sh
npm run checkpoint1
```

For a live terminal dashboard showing phases, workers, state reads, receipts, relay events and check results as they happen:

```sh
npm run checkpoint1:live
```

Use `npm run checkpoint1:live -- --plain` for streamed plain-text events (also used automatically when output is not a terminal) and `NO_COLOR=1` to disable ANSI colors.

`npm run checkpoint1` runs setup automatically if the prerequisites are missing. Generated evidence is written to `artifacts/checkpoint1/`. Use `npm run cleanup` to remove any interrupted SoroBox workers.

The product specification is in [docs/product-spec.md](docs/product-spec.md); the implementation details are in [docs/builder-spec.md](docs/builder-spec.md).
