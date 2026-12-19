# SoroBox
SoroBox is a no-code blockchain sandbox for Stellar that enables developers to create isolated environments, combine real protocols, simulate market conditions, and test complex smart contract interactions without risking real assets.

**Stage 3** · [Read the local guides](http://127.0.0.1:5191/docs) · [Test a smart contract locally](#smart-contract-playground) or review the [compatibility results and limits](docs/stage-3/validation.md).

For the development app, see [Linux and Windows desktop setup](docs/desktop.md).

Use the [developer testing checklist](docs/developer-workflow.md) to review a run. See the [security review and testing limits](docs/security-review.md) before evaluating contract authorization.

## Protocol Lab web app

Use Node `24.16.0` and npm `11.13.0`. The web app works without Docker or a Kite account.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite for the home page. Choose **Open sandbox** or visit `/sandbox` directly. The address stays at `/sandbox` as you navigate. Browser history remembers the selected project and view for Back, Forward and reload. Opening `/sandbox` in a fresh tab starts on the original Overview. Earlier section URLs and hash bookmarks still open their intended views. When serving the built site outside Vite, send workspace page requests under `/sandbox`, `/docs` and `/demo/playground` to `index.html` so direct links and reloads work. The workspace starts empty. Choose Workbench or Desktop in the workspace menu, switch themes with the sun and moon control, or press **Ctrl/⌘ K** to find tools and saved records.

In the sidebar, select a section name to open its page or the chevron to show saved items. **Recent runs** shows the five latest results and opens the full run history. Use the top-right sidebar button to switch between labels and an icon rail. On phones, the labels open over the workspace.

Choose **View demos** or open `/demo` to see real Trustless Work Escrow and Reflector Oracle runs and the interactive Statebox walkthrough. Viewing the examples requires no Docker or project data.

**Open demo playground** takes you to `/demo/playground` with the selected preset. Demo contracts, actors, environments, scenarios, calculations and run history are stored separately. Use **Exit demo** to return to `/sandbox`. On mobile, use **Demo workspace → Open sandbox**. To keep an example as a personal project, export it from the demo workspace and import the file as a new project.

- **Scenarios → Local tools** runs calculations in your browser without deploying a contract or submitting transactions. The browser retains calculation drafts, the latest 50 results, contract metadata, public references and workspace settings for the current origin.
- **Scenarios → New private scenario** uses the local playground server. Choose an existing worker’s setup or follow the prompts to upload WASM and configure an environment. **Build scenario** lets you draft steps before starting a worker. Verified WASM, private environments, saved scenarios and run reports stay on disk. Use public addresses only.

### Workspace settings and local files

Open **Settings** with **Ctrl+,** or **⌘+,** to choose a light, dark or system theme, change layout and sidebar width, review file storage or manage backups. On desktop, drag the corner of a dialog to resize it, double-click its title bar to maximize or restore it, and press **Esc** to close it.

In **Files**, select **Upload files** or drop files to save copies of source code, fixtures, notes and other project material. Search, sort, preview text, rename, download or remove a copy without changing the original. Saving a WASM file here does not register a contract. Choose **Use as contract** to open the contract workflow.

Copies are stored in IndexedDB per project and browser profile at the current site address, including the port. They survive reloads and changes to the originals. Private browsing, clearing site data or browser eviction can remove them. Keep an external backup of important files.

### Save, share and restore projects

Open the workspace name menu in the header. **New project** creates a separate workspace. **Open project** switches between saved projects, including the original workspace. Choose **Copy link to this view** to bookmark the selected project and section on this server. Export a project file to move it to another machine.

1. Use `npm run dev:playground` for a complete project with executable contracts. Save any open scenario edits. Choose **Export project**, enter a file name and select **Download project**. To transfer saved copies, check **Include local files from this project** first. This is off by default and includes every file in the project when enabled.
2. Review the `.sorobox.json` file before sharing it. The file is plain JSON and can include compiled WASM, contract references, actor addresses, role names, starting XLM balances, constructor arguments, deployments, installation dependencies, local variables, browser calculations and results, saved scenarios and their environment snapshots. Uncheck **Include private run reports and simulation results** to omit private reports, receipts and logs. Keep credentials and sensitive data out of the workspace.
3. On the receiving machine start the playground, choose **Import project**, select the file, review the inventory and select **Restore as new project**. SoroBox checks each WASM digest, inspects its interface and validates the saved plans. Opening a project never starts a worker. Only import files from trusted sources.
4. Open **Scenarios** to review and replay a saved test. In **Recent runs**, reports labeled **Imported** are read-only evidence supplied by the sender. **Review recorded calls** creates a draft when the completed steps pass validation. **Build from setup** starts with the original configuration.

Each replay starts with a new private worker. Live Docker state, public ledger snapshots, temporary signing material and unsaved edits do not transfer. Public testnet reads, contract IDs, fees and receipts can differ between runs. Stage 1 machine diagnostics are separate from project reports.

Project backups are limited to 32 MiB including encoded data, with up to 500 optional local files, 128 registered WASM files of 1 MiB each, 500 environments, 500 scenarios and 1,000 private reports. The four-worker limit is shared across projects. Private project data is saved under `artifacts/playground/projects/` by default. Browser records and local workspace names are scoped to the current browser and origin. Ordinary dev and preview can save and restore browser records, including legacy contract metadata. Use the playground server to transfer verified WASM and private scenarios.

### Test Stage 1

Choose **Demos → Open Statebox tests** or **Test private sandbox** in the demo workspace sidebar. This diagnostic always uses the bundled Statebox fixture and a machine-wide report. The standard dev and preview servers display recorded evidence from the latest CLI run. **Refresh** picks up a new report. If a run fails, **Review last pass** opens the previous successful report when available.

To run the existing Checkpoint 1 probe from the browser, install the [sandbox prerequisites](#sandbox-backend--checkpoint-1) and run `npm run setup` once. Then start the local testing server.

```sh
npm run dev:stage1
```

Open [Stage 1 tests](http://127.0.0.1:5190/demo/playground/stage1). Keep the server running until cleanup finishes. Refreshing the page reconnects to a running test. Run one probe at a time, including terminal runs.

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

Use the [Checkpoint 1 prerequisites](#sandbox-backend--checkpoint-1). Run these commands from the repository root. Setup builds the pinned Stage 1 worker and the patched [Protocol 30 Playground worker](ops/fork30), web app and [four example contracts](contracts/README.md).

```sh
npm ci
npm run setup
npm run dev:playground
```

Open the [Playground](http://127.0.0.1:5191/sandbox/playground). Docker and Stellar testnet read access are needed when starting a worker. If Docker reads time out on Linux with a local daemon, start the server with `SOROBOX_RELAY_TRANSPORT=host npm run dev:playground`. The relay uses the host for permitted reads. All deployments and writes stay inside your private worker.

Before deployment, filter **Functions** and expand a method to review its signature. After deployment, choose a running environment, contract and actor across the top. Select a function on the left to edit its typed arguments. Switching between methods preserves in-progress input until the next worker response. Changing the target, actor, function or arguments invalidates the write preview.

The personal Playground reconnects to an active interactive worker when you return. The current tab remembers which contract, actor and function you selected. **New worker** opens another setup without stopping the first one. Demo sessions have their own workspace.

In an interactive deployment, **Advance ledger** moves the private sequence and clock forward. This invalidates previews and marks older reads stale. **Save as scenario** includes each relative advance. In a draft, use **+ Advance ledger** to add one. Verify archival and TTL behavior separately.

Use **Snapshots** after deploying to save up to four points in a live interactive worker. Save a second branch before restoring the first one. Restore rewinds cached state, receipts, the private clock and the step history. Stopping or resetting the worker discards these points.

**Contracts → Import from testnet** verifies a deployed contract’s WASM and stores it locally. Under **Deployment source**, select **Testnet fork** to attach the original instance. The worker checks the digest again and fetches missing state on demand. Later reads can reflect newer testnet data. Choose **Fresh deployment** for independent initialization.

Expand a **Console** entry to inspect the reported authorization tree, events, resource footprint, typed XDR values and raw XDR. Reports bound diagnostic sizes. Availability depends on the worker.

The **State inspector** shows recorded reads for the selected deployment alongside resource estimates and initial actor funding. Repeat a read with the same actor, code, function and inputs to compare values. Reads can become stale after a write. **State changes** compares observations and shows the worker’s before and after values for transaction writes. Large values display a digest. **Console** shows call results, **Logs** lists worker messages, **Transactions** shows private call receipts and **Runtime** shows deployment receipts and worker details.

#### Try Statebox

1. Choose **Upload WASM**, select `artifacts/checkpoint1/sorobox_statebox.wasm` and save it. You can also drop a file into [Contracts](http://127.0.0.1:5191/sandbox/contracts). Review the digest and function signatures, then choose **Open in playground**.
2. Choose **New environment**. Name the environment and give each sandbox actor a positive starting XLM balance. Select the contract and deployer. Choose **Start worker**, review the setup, then **Deploy privately**.
3. **Read** `get()` to see 0. **Simulate** `add(5)` to see 5. Read `get()` again to verify the value is still 0. Each new call invalidates the last preview.
4. Simulate `set(17)`. Its return type is `void`. Choose **Apply privately**, review the exact call and confirm once. Read `get()` to see 17. Inspect the receipt in **Transactions**, the comparison in **State changes** and the worker messages in **Logs**. If the write outcome is uncertain, read the state before trying another write.
5. **Save as scenario** copies the calls into an editable draft. **Build scenario** starts a blank one. Use matching earlier outputs as inputs or expected values. Save and replay step by step or choose **Run all**. Each replay uses a fresh worker. Run history keeps the original setup, arguments, results and receipts.
6. **Reset** replaces the worker and repeats deployment if previously deployed. **Stop & clean up** ends a session. Refreshing reconnects while the worker is alive. Sessions expire after 15 minutes of inactivity. The server allows four live workers, ten actors per environment and 50 steps per scenario.

For the two-actor exercise, upload `artifacts/playground/balances.wasm`. Follow the [transfer walkthrough](docs/stage-2-validation.md#transfer-walkthrough). Native XLM funding is separate from the contract’s test units. By default, Fork trusts local authorization. Select **Verify actor signatures** in the environment to enforce the temporary source account. Use public addresses and test data only.

#### Stage 3 multi-contract scenarios

In an empty personal Playground, choose **Load bundled example** to prepare the local Reflector scenario without uploads or a running worker.

Use `npm run fixtures:compatibility -- --offline --no-build` to check local files. To retrieve missing examples, run `npm run fixtures:compatibility`. The CLI verifies downloaded files against the [pinned manifest](docs/stage-3/fixtures.json). The Blend preset also needs the [Comet dependency](docs/stage-3/dependencies.json).

1. Open the [demo Playground](http://127.0.0.1:5191/demo/playground) and choose a preset to see its requirements. **Load preset** registers the verified local files and creates a dedicated environment with test actors. Review the deployment order and edit steps before saving.
2. Start with **Add + Sum** using 01a and 01d. The Sum call refers to the new Add instance by alias. Replay the three vector assertions on a fresh worker. Try changing the expected result to see where execution stops.
3. **Two users with a token** uses 04a. Edit initialization, mint amounts and transfer recipients. Amount fields show raw units alongside the configured precision. Approval expiry uses a ledger offset. Read balances before and after writes for comparison.
4. **Soroswap** uses 04a, 06d, 06e and 06f. **Blend** uses 04a, 05a, 05b, 05c and Comet. The factories create the pair and pool respectively. SoroBox verifies the returned address against the installed digest before exposing the child. Blend uses stand-ins for the oracle, emitter and backstop’s factory reference.
5. **Verify a private upgrade** uses 07a and SB1. Review both hashes. The new interface becomes active on the original address after receipt and code verification. Reset starts with the original code.

You can also add **Install code only** to a manual setup. For an address-returning method, choose the installed child digest and an alias before simulating. For an upgrade, choose the new digest. Any edit requires a fresh simulation before confirmation. Replay retains the saved actor list, roles and funding until you explicitly use the latest environment in a revision.

#### Replay the demos

The [demo page](http://127.0.0.1:5191/demo) shows screenshots from completed private runs. To reproduce one, choose **Open demo playground**, prepare any missing dependencies below and click **Load preset**. This creates the actors and an editable plan. Save the scenario and choose **Run all** or advance one step at a time. Expand a result to see the arguments and expected value.

| Preset | Upload | Expected result |
| --- | --- | --- |
| Trustless Work Escrow | `contracts/wasm/sorobox_escrow.wasm` and the 04a token under `artifacts/testing-rounds/04-Soroswap-token/` | The early release fails with contract error 1. After approval the wrong signer fails with error 2. ReleaseSigner pays 975 test USDC to Freelancer and 25 to Platform. Escrow ends empty. |
| Reflector Oracle | `contracts/wasm/sorobox_oracle.wasm` and `contracts/wasm/sorobox_consumer.wasm` | A missing price fails eligibility. The fresh quote passes, a 30% drop fails at a 90% threshold and passes at 65%. The original price fails at age 901 seconds. |

The [single-milestone fixture](contracts/escrow/src/lib.rs) models Trustless Work locally. The [upstream project](https://github.com/Trustless-Work/Trustless-Work-Smart-Escrow/blob/main/Cargo.toml) uses SDK 26. The demo retains the small reproducible model built for the earlier worker. The preset exercises contract role checks under trusted local authorization. It does not verify wallet signatures or contact the public escrow service. Token balances use seven decimal places.

The [BTC/USD observation](contracts/reflector-btc-usd.json) comes from the [testnet capture](docs/builder-spec.md#capture-and-replay) on ledger 6,147,617. The test oracle implements the [SEP-40](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0040.md) price lookup subset with a public test setter. Replay preserves the 236-second age at capture using the private ledger clock. Prices and thresholds use integer arithmetic at 14 decimal places. Neither fixture is intended for production.

Rebuild with `cargo build --locked --release --target wasm32v1-none --manifest-path contracts/Cargo.toml`. The three binaries in `contracts/wasm/` are pinned by SHA-256 in `src/core/example-catalog.ts`. Compare rebuilds in `contracts/target/wasm32v1-none/release/` before replacing them. To refresh the screenshots after a successful run, use `SOROBOX_CAPTURE_DEMO=1 SOROBOX_LIVE_WORKER=1 npx playwright test tests/stage3-live.spec.ts -g showcase`.

#### Storage and compatibility

On startup the Playground service checks Docker for untracked private workers and relays. Cleanup requires matching session names, managed labels and local checkout mounts. A live owner process protects concurrent runs. For older resources without owner labels, recovery allows a one-hour grace period. Stage 1 workers use a separate checkpoint label.

- The service validates WASM up to 1 MiB, checks its Soroban metadata and spec, and stores verified bytes by SHA-256. Playground supports up to Protocol 30. Stage 1 keeps its original Protocol 25 baseline. Newer contracts can be inspected without adding them to the runnable catalog. Unsupported signatures have an explanation in Contracts. Inspection alone cannot prove that deployment will work.
- **Reattach WASM** matches a browser record by digest. Re-upload an older saved artifact to refresh its interface if a supported constructor is still marked unsupported. Public address references cannot supply WASM.
- The default data directory is `artifacts/playground/` with `playground.sqlite`, `wasm/` and `sessions.sqlite`. Override it with `SOROBOX_PLAYGROUND_DATA`. The demo workspace uses `projects/demo/` within this directory. It shares the four-worker limit and stays outside the project list. Temporary inspection files use the system temporary directory or `SOROBOX_PLAYGROUND_TMP`. Saved inputs and reports remain on disk after the disposable worker ends.
- Ordinary `npm run dev` and `npm run preview` retain the browser-only workflow and block playground mutations. For WASM inspection alone, build the fixtures with `bash ops/setup-fixture.sh` and run `npm run dev:playground`. No worker starts until requested.

### Run one scenario from JSON

Save a scenario and choose **Export scenario JSON**. This includes the pinned contracts, environment and saved steps. Use **Import project** to edit a separate copy. Review the included WASM and steps before running someone else’s test.

```sh
npm run build
npm run sorobox -- run test.sorobox.json --check
node dist/cli/main.js run test.sorobox.json
```

The check uses the Stellar CLI to validate the plan without Docker. Replay needs the private worker prerequisites. The CLI uses a temporary database and writes a JSON summary to standard output. Invalid input, test failures and incomplete cleanup return a nonzero exit code.

### Development checks

- `npm run test:presets` checks all seven editable presets. Set `SOROBOX_LIVE_WORKER=1` to execute them on real private workers.
- `npm run test:compatibility -- --inspect` checks the pinned interfaces. Run `npm run test:compatibility` for the full suite or append `-- --id 01d` for a single execution case. The full command exits nonzero while required checks are blocked. Reports go to `artifacts/compatibility/`.

- `npm run smoke:roadmap` checks both signed and rejected calls, storage changes, divergent snapshots and clock replay. `npm run smoke:testnet` checks a live Reflector import against the pinned capture.
- `npm run desktop:smoke` checks startup, restart and storage with a temporary Linux desktop profile. See [desktop setup](docs/desktop.md) for the separate dependencies.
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

`npm run checkpoint1` runs setup automatically if the prerequisites are missing. Generated evidence is written to `artifacts/checkpoint1/`. Use **Settings** or `npm run cleanup` to sweep abandoned Stage 1 and Playground workers. The sweep leaves active owners, foreign checkouts and unverifiable resources alone.

The product specification is in [docs/product-spec.md](docs/product-spec.md); the implementation details are in [docs/builder-spec.md](docs/builder-spec.md).
