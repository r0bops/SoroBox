# SoroBox
SoroBox is a no-code blockchain sandbox for Stellar that enables developers to create isolated environments, combine real protocols, simulate market conditions, and test complex smart contract interactions without risking real assets.

## Protocol Lab web app

Use Node `24.16.0` and npm `11.13.0`. The web app works without Docker or a Kite account.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. The workspace starts empty. Switch between the dark Workbench and light Desktop in the workspace menu, or press **Ctrl/⌘ K** to find tools and saved records.

Contracts, public references, actors, variables, environment configurations, scenario drafts and the latest 50 calculation results belong to the current browser and origin. Only WASM metadata is retained. Use public addresses only. Signing, deployment and worker control stay outside the web app.

**Workspace menu → Mock activity** to review the results. Pending mock submissions and workspace changes survive reload in the same browser and origin.

The [Kite design](https://kite.new/p/v24qz4an49cpa42e) is bundled locally. Its runs, integrations, accounts, and environments are examples. The browser can inspect WASM metadata, calculate price shocks, and build and replay ordered local scenarios. It stores saved scenarios, the last 50 local results, public references, and artifact metadata in this browser. WASM bytes stay out of storage. Do not enter secrets.

**Workspace menu → Checkpoint 1 report** reads the latest CLI report from `artifacts/checkpoint1/report.json` through the local dev or preview server. This is the only live backend connection. The UI does not launch workers, deploy contracts, fetch live quotes, sign, or submit transactions. Use the CLI below for actual private execution.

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
