<h1 align="center">SoroBox</h1>

<p align="center">
  <strong>A local workspace for testing and debugging Stellar smart contracts.</strong>
</p>

<p align="center">
  <a href="#how-it-works"><img alt="Stellar Soroban" src="https://img.shields.io/badge/Stellar-Soroban-141414"></a>
  <a href="ops/fork30/README.md"><img alt="Protocol 30 private worker" src="https://img.shields.io/badge/Private%20worker-Protocol%2030-6c4bc1"></a>
  <a href="LICENSE"><img alt="Apache 2.0 license" src="https://img.shields.io/badge/License-Apache%202.0-2879a8"></a>
</p>

<p align="center">
  <a href="https://sorobox.vercel.app"><strong>Live demo</strong></a> ·
  <a href="https://sorobox.vercel.app/demo">/demo</a> ·
  <a href="https://sorobox.vercel.app/docs">/docs</a> ·
  <a href="https://sorobox.vercel.app/sandbox">/sandbox</a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#try-the-vault-demo">Vault demo</a> ·
  <a href="#verify-the-sandbox">Verification</a> ·
  <a href="docs/pitch/SoroBox-pitch.pptx">Pitch deck</a>
</p>

SoroBox lets Stellar developers deploy compiled Soroban contracts to a private worker, call them through typed forms, and inspect what changed. A test can span several contracts and actors. Save it as a scenario, run it against a table of inputs, and export the evidence for a teammate or CI.

Built for **Build Your Bridge**, in the **Open / Builder Tools** category. The hackathon walkthrough runs a vault boundary suite and shows how to test a local escrow model and a captured oracle quote. [Hackathon](https://www.risein.com/programs/build-your-bridge-hackathon) · [Demo walkthrough](docs/pitch/recording-guide.html)

![Private Trustless Work escrow scenario showing two expected rejections and successful balance checks](web/public/demo/trustless-work-escrow.png)

*A private escrow run checks who can release funds, then verifies the payout, fee and final escrow balance.*

## The problem

A smart contract can pass on Tuesday and fail on Wednesday because the quote changed, an entry expired, or a different account signed the call. On a shared testnet, the conditions that caused a failure can change before a teammate gets a chance to inspect it.

SoroBox lets you choose the actors, starting balances, contracts and clock for a private test. Capture the testnet reads a run depends on and replay those observations offline. When you change the contract, you can compare the new build against the same recorded inputs.

## How it works

```mermaid
flowchart LR
    Inputs["Local WASM, bundled fixtures<br/>or deployed testnet contract"] --> Lab["Browser, Electron or CLI"]
    Lab --> Plan["Environment, scenario and suite"]
    Plan --> Worker["Disposable Protocol 30<br/>Soroban Fork worker"]
    Worker --> Evidence["Receipts, assertions,<br/>storage and authorization"]
    Worker --> Relay["Read-only relay"]
    Relay --> Testnet["Stellar testnet"]
    Fixture["Captured reads"] --> Offline["Offline relay"]
    Offline --> Worker
    Evidence --> Exports["JSON, JUnit and debug bundles"]
```

Live and capture runs read public testnet data through a restricted relay. Deployments, calls that change state, and ledger advances happen inside the private worker. Offline replay serves recorded observations and stops if a required observation is missing.

| Workflow | What you can do |
| --- | --- |
| **Playground** | Inspect a contract's interface, choose an actor, simulate a call, then review and apply it privately. |
| **Environments** | Set up several contracts, test identities, balances and startup calls. Move the private clock forward to test stale prices or storage lifetimes. |
| **Scenarios and suites** | Save calls and assertions, test input matrices and expected contract errors, and export results as JSON or JUnit. |
| **Inspector and comparisons** | Review typed XDR, errors, receipts, events, storage changes and authorization evidence when available. Compare two WASM versions against paired offline inputs. |
| **Snapshots and history** | Checkpoint and branch a private worker, or start from a supported recorded testnet height. |
| **Project sharing** | Export a working setup, download a fixture for offline replay, or share a redacted debug bundle for one result. |

## Quick start

Commands run from the root of the **SoroBox** repository. Use Node.js **24.16.0** and npm **11.13.0**.

### Browse the demos

```sh
git clone https://github.com/r0bops/SoroBox.git
cd SoroBox
npm ci
npm run dev
```

Open the address printed by Vite. Choose **View demos** at `/demo` to inspect recorded escrow and oracle runs, **Open sandbox** at `/sandbox` for the workspace, or `/docs` for built-in guides. This mode needs only Node and npm and supports browser tools, files and recorded examples.

Use `npm run build` and `npm run preview` to preview the production web build. For static hosting, serve `dist/web` and route workspace and guide page requests to `index.html` so direct links and reloads work.

### Smart Contract Playground

For live private execution, use Linux or a Linux environment under WSL2 with Bash, Git, a Rust build toolchain, **Rust/Cargo 1.95.0**, the `wasm32v1-none` target, **Stellar CLI 26.1.0**, and a running Docker daemon. Setup downloads pinned source, dependencies and Docker images. Live workers need read access to Stellar testnet.

With Rust installed, `cargo install --locked stellar-cli --version 26.1.0` installs the CLI version used in CI.

```sh
rustup target add wasm32v1-none
docker info
npm ci
npm run setup
npm run dev:playground
```

Open the [Playground](http://127.0.0.1:5191/sandbox/playground). Setup builds the pinned Fork workers and example contracts. On subsequent launches, run `npm run dev:playground`.

Try a first call with **Upload WASM** and select `artifacts/checkpoint1/sorobox_statebox.wasm`. Save it, open it in Playground, create an environment with Alice, then select **Start worker → Deploy privately**. Read `get()` and expect `0`. Simulate `add(5)` and expect `5`, then read `get()` again and expect `0`. Simulate `add(5)` again and choose **Apply privately** to commit it. Read `get()` and expect `5`. Check the receipt, save the calls as a scenario, and stop the worker when finished. [Step-by-step Statebox guide](http://127.0.0.1:5191/docs/quickstart)

If the Docker relay times out and the Linux host can reach Stellar testnet, restart with `SOROBOX_RELAY_TRANSPORT=host npm run dev:playground` on a local Docker daemon. This uses the same restricted read policy through the host.

## Try the vault demo

The vault example starts Alice with a balance of **100** inside the contract. Each row starts with fresh private state. Expected rejections pass only when the contract returns the specified error and the balance assertions hold.

1. Open the [private workspace](http://127.0.0.1:5191/sandbox) and choose **Import project** from the project menu.
2. Select [deposits.sorobox.json](fixtures/suites/deposits.sorobox.json), review the contents and choose **Restore as new project**.
3. Open **Test suites** in **Deposit boundary suite**, select **Capture testnet reads** as the suite data source, and choose **Run all**.
4. Open **Inspector** and select the over-balance case. Review the rejection and the two balance reads. Return to the suite job history and use **Export report** for JSON or JUnit.
5. Set the suite data source to **Offline replay** and run the same cases against the recorded reads. [Capture, replay and compare guide](docs/cli-workflow.md#capture-once-and-replay-in-the-browser)

| Deposit | Expected result | Alice's balance | Vault balance |
| ---: | --- | ---: | ---: |
| −1 | `NegativeAmount` (#1) | 100 | 0 |
| 0 | `ZeroAmount` (#2) | 100 | 0 |
| 1 | Applied | 99 | 1 |
| 100 | Applied | 0 | 100 |
| 101 | `InsufficientBalance` (#3) | 100 | 0 |

## How SoroBox uses Stellar

| Integration | What the demo verifies |
| --- | --- |
| **Soroban** | Typed invocation from WASM metadata, multi-contract deployment, simulated and applied private calls, and local inspection of the resulting ledger state. [Contracts](contracts/README.md) |
| **Trustless Work** | A local single-milestone model tests premature release, the release signer's role, the payout, the fee and the final escrow balance. [Private escrow preset](http://127.0.0.1:5191/demo/playground?preset=trustless-work-escrow) |
| **Reflector** | A local oracle replays a BTC/USD observation captured on Stellar testnet. The consumer checks missing data, a price drop and a stale quote. A separate read-only flow captures current quotes or compatible recent ledger observations. [Oracle preset](http://127.0.0.1:5191/demo/playground?preset=reflector-oracle) · [Historical state](docs/connected-history.md) |
| **OpenZeppelin and Stellar demo wallets** | Two pinned wallet examples exercise missing and invalid credentials, a successful private transfer and the nested authorization callback. [Wallet verification](ops/fork30/README.md#signed-private-scenarios) |

The **Integrations** catalog also includes local fixtures modeled on Blend, Soroswap, Aquarius, DeFindex, OpenZeppelin upgrades and Stellar Asset Contracts. [Collection manifests](collections/) · [Current verification](docs/implementation-status.md#browser-verification)

## CLI and CI

The CLI shares the private execution engine with the UI. These commands use a checked-in fixture. The last command replays it and requires the private worker setup, including Docker.

```sh
npm run build
node dist/cli/main.js help
node dist/cli/main.js fixture inspect fixtures/examples/add-sum.fixture.json
node dist/cli/main.js run fixtures/examples/add-sum.fixture.json --offline
```

For CI, define a [`sorobox.json` manifest](docs/cli-workflow.md#initialize-a-manifest) that pins artifacts, scenarios, suites and fixture digests. Run `test` against a reviewed baseline and use `compare --versions` to evaluate two pinned WASM builds. Policies can check outputs, storage and authorization evidence, and enforce budgets for estimated fees, CPU and memory. Reports are available as text, JSON and JUnit. [CLI commands and exit codes](docs/cli-workflow.md)

The repository workflow separates worker-free pull request checks from Docker runs on trusted refs. It also defines optional jobs for full compatibility, read-only testnet verification and release signing. [GitHub Actions workflow](.github/workflows/checks.yml)

## Verify the sandbox

| Claim | Reproduce it |
| --- | --- |
| A suite detects boundary failures and replays its recorded inputs | Run the [vault walkthrough](#try-the-vault-demo). Confirm five passing cases, then check the replay's offline provenance in Inspector. |
| Private workers start with independent state and clean up afterward | Run the [Checkpoint 1 probe](#sandbox-backend--checkpoint-1). It compares two workers, checks simulation and reset behavior, and records cleanup. |
| A fixture can execute offline | Run the [CLI fixture replay](#cli-and-ci). Inspect its transport evidence for zero upstream attempts. |
| The worker accepts the pinned interfaces and exercises supported signed flows | Prepare the pinned inputs with `npm run fixtures:compatibility`, then run `npm run test:compatibility -- --inspect` for interfaces or `npm run test:compatibility -- --id 07d,07e` for the signed wallet cases. |

### Reproduce a private run

In **Test suites → Open offline example**, keep **Offline replay** selected and choose **Run all**. SoroBox opens a separate project with five recorded deposit cases. No public RPC is needed once Docker and the private worker images are available. In **Integrations → Offline fixtures**, choose **Step through** to save a mid-run checkpoint. A saved frozen branch includes its source and resumes without live reads.

For a second execution engine on Linux x64, use **Environments → Standalone check** or run the following commands from a prepared checkout. The [Stellar Quickstart](https://github.com/stellar/quickstart) image runs in local mode with no Docker network, exposed ports or host mounts. SoroBox checks unsigned transaction rejection, uses a temporary signer and removes the container. This mode supports one call on a fresh deployment with no constructor arguments. Pass signed 32-bit arguments as `i32:N` or other Soroban values as `xdr:BASE64`. Omit `--apply` to simulate only after deployment.

```sh
docker pull stellar/quickstart@sha256:f8dd0c79f27b65a943e4038d4749189a2d28b11fbc573f0fd3b7cb44d81bf6c9
npm run test:standalone
npm run sorobox -- standalone artifacts/testing-rounds/01-Stellar-arithmetic/01a*.wasm add i32:2 i32:3 --apply
```

### Development checks

```sh
npm run check
npm run build
bash ops/setup-fixture.sh
npm run fixtures:compatibility
npm test
npx playwright install chromium
npm run test:web
```

Fixture preparation requires the Rust toolchain, Stellar CLI and a network connection for digest-verified example downloads. On Debian or Ubuntu install `pkg-config` and `libdbus-1-dev` before building Stellar CLI with Cargo. The unit tests run offline after setup. Browser tests use disposable data. To verify the live vault workflow after worker setup, run:

```sh
SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host npx playwright test tests/roadmap-ui.spec.ts --grep "live private suite" --workers=1
```

The host transport in this command is for Linux with a local Docker daemon. Omit that setting to use the default Docker relay. See the [local verification results](docs/implementation-status.md#browser-verification) for recorded outcomes.

### Sandbox backend · Checkpoint 1

The standalone isolation diagnostic uses the pinned Protocol 25 worker. Install the [Playground prerequisites](#smart-contract-playground), then run `npm run checkpoint1` or `npm run checkpoint1:live`. For the interactive browser check, run `npm run setup`, then `npm run dev:stage1` and open [Stage 1 tests](http://127.0.0.1:5190/demo/playground/stage1). Run one probe at a time and allow it to finish cleanup. Reports are written to `artifacts/checkpoint1/`. [Checkpoint report](docs/checkpoint-1-report.md) · [Validation log](docs/checkpoint-1-validation.md)

## Desktop, project data and limits

Download the [desktop beta for Linux and Windows](https://github.com/r0bops/SoroBox/releases). The packages are unsigned. Private workers require Docker on Linux or WSL2.

To develop on Linux, run `npm run desktop:install` and `npm run desktop` from the prepared checkout. Electron opens an isolated profile and starts its own loopback backend. The [desktop guide](docs/desktop.md) covers WSL2 development, optional private-worker tools, diagnostics, folder grants and backups.

- **Project data.** Web worker data lives under `artifacts/playground/projects/` by default. Uploaded copies in **Files** are stored in IndexedDB per project and browser origin. Export a `.sorobox.json` to transfer a project. Include local files or reports as needed and review the contents before sharing. Use workspace backups for stored checkpoints. [Migration and recovery](docs/migration-recovery.md)
- **Authorization and fees.** The default trusted-local profile exercises contract logic. Use signed private environments to test supported signature policies. Fee and resource figures are estimates, and private runs use test identities and funds. [Security and coverage](docs/security-review.md)
- **Recorded state.** Live reads can change between runs. Offline replay fixes the observed inputs, and deeper history requires a supplied recording or an operator-pinned archive. [History coverage](docs/connected-history.md)
- **Compatibility and release status.** The full compatibility run reports a blocked Fibonacci case at the normal host budget. The supported execution backend is the patched Protocol 30 Fork. Public Trustless Work signing is disabled. Linux AppImage and archive checks passed locally. Windows packages passed checks under Wine. Native Windows 11 and WSL2 validation and production signing remain pending. [Implementation status](docs/implementation-status.md)

## Repository layout

| Path | Contents |
| --- | --- |
| [`web/`](web/) | Vite and TypeScript workspace, demo pages and built-in guides |
| [`src/core/`](src/core/) | Scenario execution, SQLite stores, fixtures, suites, reports and comparisons |
| [`src/backends/`](src/backends/) | Fork worker lifecycle, restricted relays and backend profiles |
| [`src/cli/`](src/cli/) | CLI commands, manifest workflow and terminal dashboard |
| [`desktop/`](desktop/) | Electron shell and local backend launcher |
| [`contracts/`](contracts/) | Rust Soroban fixtures and bundled WASM |
| [`collections/`](collections/) and [`fixtures/`](fixtures/) | Integration packages, example projects and replay inputs |
| [`ops/`](ops/) and [`tests/`](tests/) | Setup scripts, pinned worker patches, smoke checks and Playwright tests |
| [`docs/`](docs/) | Developer guides, architecture, validation evidence and pitch materials |

## Contributing

Use the [developer workflow](docs/developer-workflow.md) to reproduce a change and collect evidence. For an issue report, include the SoroBox revision, worker profile, expected result and observed result. If you can share the failure, attach a reviewed fixture, report or debug bundle. [GitHub issues](https://github.com/r0bops/SoroBox/issues)

## License

SoroBox is licensed under [Apache 2.0](LICENSE). Font and icon notices are in [web/public/licenses](web/public/licenses/).
