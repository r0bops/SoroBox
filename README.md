# SoroBox

**Stellar Hacks: Full Orbit**

**Turn any failed Stellar transaction into a test that proves your fix works.**

Paste a failed testnet transaction, reproduce it privately with captured reads, swap in your fixed WASM, inspect the exact diff, and export a CI regression test.

Start with a single failed Soroban contract invocation. The [recorded walkthrough](https://sorobox.vercel.app/sandbox?flow=failed-tx) shows a vault rejecting a deposit equal to the available balance. The original WASM rejects `100 >= 100`. The fix checks `100 > 100` and lets all 100 units move into the vault. You can verify both builds without a wallet.

[How to run](#how-to-run) · [Testnet proof](#on-chain-testnet-proof) · [Limitations](#limitations--unfinished) · [Developer guides](https://sorobox.vercel.app/docs) · [License](LICENSE)

## How to run

### 1. Zero setup · 30 seconds

Open [sorobox.vercel.app/sandbox](https://sorobox.vercel.app/sandbox) and select **Failed TX → Proven Fix**. Inspect the invocation, select **Compare both WASMs**, then **Export regression**. The browser displays a recorded **private** transaction. You can download its evidence without contacting Stellar.

If the hosted site still shows the previous release, use the local build below. With just Node 24 and npm installed, a fresh clone can verify the bundled recording without installing dependencies or using Docker.

```sh
npm run judge:demo -- --recorded
```

### 2. One command · Docker

From the repository root on Linux or WSL2, with Docker Engine, BuildKit, the Compose plugin and a local Docker socket available, run

```sh
docker compose up
```

The initial build downloads the toolchains, compiles both pinned workers and prepares fixtures. Allow several minutes and internet access. Once the server reports ready, open [127.0.0.1:5191/sandbox](http://127.0.0.1:5191/sandbox?flow=failed-tx). In a second terminal run

```sh
npm run judge:demo
```

The command detects the running Compose service. Without Node on the host, use `docker compose exec -T sorobox npm run judge:demo`. Look for **offline worker replay · 0 upstream requests**. If Docker or the worker is unavailable, the default command prints setup instructions and verifies only the pinned recording. **Use `--require-worker` in CI** to fail instead of falling back.

**Docker socket privileges.** Compose mounts `/var/run/docker.sock` so SoroBox can start sibling workers on your Docker daemon. This grants control over the daemon, including the ability to mount host files. On a rootful daemon that is effectively root access to the host. Only run trusted checkouts on a dedicated or trusted machine. Keep the HTTP service on loopback. Never expose this configuration as a public or multi-tenant service. The build uses host networking for dependency downloads. The Docker socket is used at runtime only.

Run `docker compose down` to stop the app. The named runtime volume retains projects. Use `docker compose up --build` after changing source. If Docker is unreachable, start the daemon and check `docker info` and `docker compose version`.

### 3. Desktop release or from source

The unsigned [v0.1.0-beta.1 desktop release](https://github.com/r0bops/SoroBox/releases/tag/v0.1.0-beta.1) predates the Full Orbit flow. Verify its checksums and follow the [desktop instructions](docs/desktop.md). Private workers need Docker on Linux x64 or the **SoroBox (WSL2)** shortcut on Windows. Use the current checkout for the judge demo.

For source builds use Linux or WSL2 with Bash, Git, Node 24.16.0, npm 11.13.0, Rust 1.95.0 with `wasm32v1-none`, Stellar CLI 26.1.0 and a running Docker daemon. On Debian or Ubuntu install `build-essential pkg-config libdbus-1-dev libudev-dev`. Stop Compose first to free port 5191.

```sh
npm ci
npm run setup
npm run dev:playground
```

Open [the local sandbox](http://127.0.0.1:5191/sandbox). The live relay uses a dedicated Docker bridge with a 1280-byte MTU. If public reads time out, unset any custom `SOROBOX_EGRESS_NETWORK`. With a local Linux daemon you can also try `SOROBOX_RELAY_TRANSPORT=host npm run dev:playground`.

## Smart Contract Playground

1. Open **Failed TX → Proven Fix** locally and choose **Paste a failed testnet TX**. Supply the 64-character hash and choose a saved candidate from Contracts or upload a fixed Soroban WASM up to 1 MiB. Uploads stay in Contracts.
2. SoroBox reads the transaction from testnet, checks the hash and failed operation result, then simulates each build to capture the dependencies of both paths. Two disposable workers run the same invocation with the original and candidate executables at the same address. A missing offline read, changed ledger or unexpected result stops verification.
3. Compare contract error, CPU, memory, return XDR and storage changes. Check the intended business outcome before accepting the candidate. A successful return alone cannot establish correctness.
4. Download the JSON fixture and save it at the repository root. It contains both WASMs, invocation data, public reads and expected results. Review it before sharing or committing it. From a prepared checkout or with Compose running, verify the saved file with

```sh
npm run judge:demo -- --require-worker regression.sorobox.json
```

To stay in the browser, choose **Replay on private worker** to verify the recording or **Open regression file** to rerun a download. Selecting a file starts private execution, so only open trusted exports. A successful replay shows **Verified offline · 0 upstream requests**. Expand a storage change to see the ledger entry before and after the fix.

From a prepared source checkout you can also capture a failed call or consume the export as structured JSON in CI. Set `FAILED_TX` to a failed testnet transaction hash for the first command. Skip that command when you already have the browser export.

```sh
node dist/cli/main.js prove "$FAILED_TX" --wasm ./fixed.wasm --out regression.sorobox.json
node dist/cli/main.js fixture inspect regression.sorobox.json
node dist/cli/main.js run regression.sorobox.json --offline
```

A matching replay exits 0. Missing prerequisites, altered evidence, missing reads and mismatches exit nonzero. Review and pin fixtures in version control. A file's own digest alone does not authenticate its publisher.

### Expected judge result

The [bundled regression](web/public/failed-tx.sorobox.json) is a private execution at ledger 6358984. Its transaction hash is `c6862c457b12c393c6cffd701bdce37169c77d3c160fabe02c56c95134befb9f`. The [boundary bug](ops/orbit-original.patch) and [corrected contract](contracts/deposit/src/lib.rs) differ by one comparison. The [recorder](ops/record-regression.mjs) uses captured reads from the offline deposit project.

| Measurement | Original FAIL · error #3 | Fixed PASS | Change |
| --- | ---: | ---: | ---: |
| CPU instructions | 292,366 | 328,388 | +36,022 |
| Memory bytes | 1,138,622 | 1,140,332 | +1,710 |
| Ledger changes | 0 | 2 | +2 |
| Account balance | 100 | 0 | −100 |
| Vault balance | 0 | 100 | +100 |

The Playground also supports multi-contract scenarios, test suites, actors, environment controls and saved projects. See the [worker implementation notes](ops/fork30/README.md) and [other examples](https://sorobox.vercel.app/demo).

## On-chain Testnet Proof

Vault [`CC54MZHVZBWRTX5YGNNPRXEHYOINTZPXGRDEYQEHXFVZYTDIAMT2V6UD`](https://stellar.expert/explorer/testnet/contract/CC54MZHVZBWRTX5YGNNPRXEHYOINTZPXGRDEYQEHXFVZYTDIAMT2V6UD)

| Invocation | Testnet ledger | Transaction |
| --- | ---: | --- |
| initialize · success | 6359170 | [`d224804058a5f4ebec67969869a36049d6ac7a66c6af093f8dbeb95d39574ed3`](https://stellar.expert/explorer/testnet/tx/d224804058a5f4ebec67969869a36049d6ac7a66c6af093f8dbeb95d39574ed3) |
| deposit · success | 6359171 | [`9624d611b68eb440c2846704165443ba6818886913c5e2eb35bafddb69ab0e6c`](https://stellar.expert/explorer/testnet/tx/9624d611b68eb440c2846704165443ba6818886913c5e2eb35bafddb69ab0e6c) |
| redeem · success | 6359172 | [`77ed62345da66a73bd15f1c416433ab0e424b055b4560c2e6d21b3a8e39e5ac5`](https://stellar.expert/explorer/testnet/tx/77ed62345da66a73bd15f1c416433ab0e424b055b4560c2e6d21b3a8e39e5ac5) |
| Deliberately failed invocation | Pending | Awaiting approval to broadcast one testnet transaction. |

The three public calls demonstrate the vault lifecycle. The failed deposit shown above ran privately. It has no public explorer entry.

## Pre-Dec 14 Work Disclosure

Before December 14, 2026, this repository contained only [`24c735e`](https://github.com/r0bops/SoroBox/commit/24c735e) from December 8, with `LICENSE` and a two-line `README.md`. Local Checkpoint 1 exploration tested Protocol 25 isolation using two Docker Fork workers. The archived [December 10](docs/archive/checkpoint-1-report-2026-12-10.md) and [December 13](docs/archive/checkpoint-1-report-2026-12-13-1937.md) reports were committed on December 16.

Everything else was built from December 16 onward, including the Protocol 30 Playground, scenarios and test suites, captured reads and offline replay, fixtures, two-WASM comparison, history, integrations, desktop packaging, CLI and Failed TX → Proven Fix.

## Limitations & Unfinished

- Transaction reproduction uses state captured at reproduction time unless the previous ledger falls within the supported 32-ledger recent history window. Recent reconstruction requires sufficient ledger evidence. The worker stops if it cannot establish the requested state. RPC retention and testnet resets limit availability.
- Import accepts a single trapped or resource-limited Soroban invocation with a standard transaction source as caller. The test checks private behavior and cannot certify that a new submission would be admitted. Private replay uses trusted local authorization. Fee-bump transactions, admission errors, wallet policy failures and arbitrary multi-operation transactions are outside this workflow. A candidate that needs new uncaptured dependencies may require a new capture.
- The hosted site is browser-only. Live execution requires local Docker. The dedicated public failure and its end-to-end replay remain pending.
- Public writes are disabled by default. `PublicReadClient` blocks `sendTransaction`. No judge or CI step deploys a contract or spends testnet funds.
- Native Windows 11 installation and WSL2 private-worker acceptance still require Windows verification. The beta is unsigned. Linux checks cannot establish native Windows compatibility.

### Optional testnet deployment

From a prepared source checkout, verify the candidate against its exported regression. This example runs locally without a key. It replays both builds and returns `"submitted": false`.

```sh
node dist/cli/main.js testnet deploy --wasm contracts/wasm/sorobox_deposit.wasm --fixture web/public/failed-tx.sorobox.json --source-env SOROBOX_TESTNET_SECRET
```

Only an explicit `--submit` plus a funded testnet seed in the named environment variable permits a public deployment. That action can upload code and create a new contract, spending testnet fees. It never upgrades the original address. The CLI refuses CI environments and checks the deployed code digest. Keep secrets out of flags, files, build jobs and version control. Read [the deployment instructions](docs/cli-workflow.md#testnet-deployment) before using this option.

## Local verification

```sh
npm run build
npm run check
npm test
node --test desktop/backend.test.mjs
npx playwright install chromium
SOROBOX_LIVE_WORKER=1 npx playwright test tests/home.spec.ts tests/hosted.spec.ts tests/regression.spec.ts
npm run judge:demo -- --require-worker
```
