# SoroBox
SoroBox is a no-code blockchain sandbox for Stellar that enables developers to create isolated environments, combine real protocols, simulate market conditions, and test complex smart contract interactions without risking real assets.

## Populated prototype · mockup branch

This branch adds the 70-screen design and interactive example records on top of the empty workspace on `main`. Open `/#/new/overview` or choose **Open empty workspace** in the workspace menu to use the clean interface on this branch. Return to `/#/design` for the sample screens. Each mode uses separate browser storage. On `main`, only the clean workspace is included.

## Protocol Lab web app

Use Node `24.16.0` and npm `11.13.0`. The web app works without Docker or a Kite account.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. The [Workbench](http://127.0.0.1:5173/#/workbench/1) opens on Oracle price shock. Click **Protocol Lab** to switch to the [Desktop overview](http://127.0.0.1:5173/#/desktop/1), or press **Ctrl/⌘ K** to search all 70 screens. Press **?** for shortcuts. Wide tables scroll horizontally on smaller screens.

Press **Shift+D** or click **Sample data** to open the design map. It groups the Workbench and Desktop screens by workflow. Use **Restart walkthrough** there to clear the mock state. The [design handoff](docs/prototype-handoff.md) describes the visual conventions, walkthroughs and integration points.

The mock layer covers sandbox lifecycle, deployment, funding, signer setup, escrow outcomes and integration setup. Use **Protocol Lab → Mock activity** to review the results. Pending mock submissions and workspace changes survive reload in the same browser and origin.

The [Kite design](https://kite.new/p/v24qz4an49cpa42e) is bundled locally. Its runs, integrations, accounts, and environments are examples. The browser can inspect WASM metadata, calculate price shocks, and build and replay ordered local scenarios. It stores saved scenarios, the last 50 local results, public references, and artifact metadata in this browser. WASM bytes stay out of storage. Do not enter secrets.

**Protocol Lab → Checkpoint 1 report** reads the latest CLI report from `artifacts/checkpoint1/report.json` through the local dev or preview server. This is the only live backend connection. The UI does not launch workers, deploy contracts, fetch live quotes, sign, or submit transactions. Use the CLI below for actual private execution.

- `npm run build` compiles the CLI and builds the web app into `dist/web`. Use `npm run preview` to serve the build.
- `npm run check` checks both TypeScript projects. Run `npm test` after building to exercise the CLI.
- `npx playwright install chromium` installs the browser for `npm run test:web`. Set `CHROMIUM_PATH` to use a locally installed browser instead.

The generated layers, vector artwork, and shared screen fragments live in `web/design/`. To regenerate them from trusted local Kite layer arrays, run `node ops/import-kite.mjs workbench.json desktop.json`. Keep the original frame numbering for routing. Edit interactions in `web/*.ts` and responsive overrides in `web/styles.css`. Third-party font and icon notices are in `web/public/licenses/`.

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

The product specification is in [docs/product-spec.md](docs/product-spec.md); the implementation details are in [docs/builder-spec.md](docs/builder-spec.md); the Kite-ready UX/UI mockup specification is in [docs/kite-ux-ui-mockup-spec.md](docs/kite-ux-ui-mockup-spec.md).
