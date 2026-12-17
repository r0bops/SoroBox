# SoroBox
SoroBox is a no-code blockchain sandbox for Stellar that enables developers to create isolated environments, combine real protocols, simulate market conditions, and test complex smart contract interactions without risking real assets.

**Next development milestone** · [Stage 2 — Smart Contract Playground](docs/stage-2-smart-contract-playground.md) starts with WASM upload and typed function discovery. Reflector follows in Stage 3.

## Protocol Lab web app

Use Node `24.16.0` and npm `11.13.0`. The web app works without Docker or a Kite account.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. The workspace starts empty. Choose Workbench or Desktop in the workspace menu, switch themes with the sun and moon control, or press **Ctrl/⌘ K** to find tools and saved records.

Contracts, public references, actors, variables, environment configurations, scenario drafts and the latest 50 calculation results belong to the current browser and origin. In ordinary dev/preview only browser WASM metadata is retained. The opt-in Stage 2.1 playground server stores verified WASM bytes and interfaces locally on disk as described below. Use public addresses only. Browser scenarios are local calculations. They do not deploy contracts or submit transactions.

### Test Stage 1

Select **Test private sandbox** on Overview or **Stage 1 tests** in navigation. The standard dev and preview servers display recorded evidence from the latest CLI run. **Refresh** picks up a new report. If a run fails, **Review last pass** opens the previous successful report when available.

To run the existing Checkpoint 1 probe from the browser, install the [sandbox prerequisites](#sandbox-backend--checkpoint-1) and run `npm run setup` once. Then start the local testing server.

```sh
npm run dev:stage1
```

Open [Stage 1 tests](http://127.0.0.1:5190/#/new/stage1). Keep the server running until cleanup finishes. Refreshing the page reconnects to a running test. Run one probe at a time, including terminal runs.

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

### Stage 2.1 — Upload WASM and discover functions

Stage 2.1 adds an opt-in local playground server. It needs Node, Rust/Cargo and Stellar CLI, but no Docker worker for this milestone.

```sh
bash ops/setup-fixture.sh
npm run dev:playground
```

Open [Contracts](http://127.0.0.1:5191/#/new/contracts). The playground stores verified uploads on this machine in `artifacts/playground/` (`playground.sqlite` plus `wasm/<sha256>.wasm`), outside the browser and web root. Override the storage directory with `SOROBOX_PLAYGROUND_DATA`; temporary inspection files use the system temporary directory (or `SOROBOX_PLAYGROUND_TMP`) and are removed after every request.

- Use **Upload WASM** or drag-and-drop a `.wasm` of at most 1 MiB. Saving is explicit. The original bytes go to `POST /api/playground/artifacts` over loopback with same-origin, host and custom anti-CSRF checks. The server computes SHA-256, validates `contractenvmetav0` and `contractspecv0` with the pinned Stellar CLI `26.1.0`, and stores the verified interface by digest.
- Open a saved artifact to see file name, byte size, digest, required protocol, backend ceiling (Protocol 25), compatibility, signatures, constructor, searchable functions with expandable arguments/returns, and referenced type definitions. Unsupported argument types and required constructors are labeled with reasons. Passing inspection does not execute the WASM or prove runtime worker compatibility. Execution controls are intentionally not exposed in 2.1.
- Protocol 28, malformed WASM, missing/malformed metadata or spec, conflicting/unreasonable spec data and files over 1 MiB are rejected without creating an artifact record or leaving temporary files.
- Legacy browser metadata records still show **Reattach WASM**. Reattach verifies the selected file's SHA-256 before saving its verified interface; a mismatch leaves the record untouched. A public address reference cannot supply a local artifact.
- Ordinary `npm run dev` and `npm run preview` stay read-only: the API reports playground unavailable and rejects playground mutations, while the original metadata inspection path remains available.
- `ops/setup-fixture.sh` builds Statebox, the `is_above` i64/bool fixture and the `playground_edge` constructor/Bytes fixture. See the [Stage 2.1 validation report](docs/stage-2-1-validation.md).

### Development checks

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
