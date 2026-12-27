# CLI, manifest and CI workflow

Run these commands from the repository root after `npm ci` and `npm run build`. Use `node dist/cli/main.js <command>` or `npm run sorobox -- <command>`; `npm run sorobox -- help` prints the command summary. Machine output goes to stdout or the requested `--out` file, and diagnostics go to stderr.

The CLI shares the same private engine as the web workspace. `init`, manifest validation, `report`, `fixture inspect` and `history validate` need no Docker worker. `test`, `compare --versions`, `build`, `capture`, `run` replay and `bundle replay` need the relevant local prerequisites; none of them publishes to a public network.

## Failed TX → Proven Fix

Use the source checkout and run `npm run setup` first. The following workflow needs a single failed Soroban invocation still available from the pinned testnet RPC. The command checks the transaction hash and operation result, then captures the read sets of the original and the candidate. It does not sign or submit the imported transaction. An existing output file is never overwritten.

```sh
node dist/cli/main.js prove "$FAILED_TX" --wasm ./fixed.wasm --out regression.sorobox.json
```

The output uses `sorobox-regression` version 1. It holds both builds, the invocation with envelope signatures removed, captured ledger reads and expected execution results. A recent capture also contains the reconstructed previous ledger. A current-state replay may differ from the original public failure. Check the contract error and the changed entries before accepting it as a regression.

Review files before running them. The following preflight commands only inspect local evidence. They validate the digest, network, invocation, WASM identities and recorded outcome. They do not establish the publisher's identity.

```sh
node dist/cli/main.js fixture inspect regression.sorobox.json
node dist/cli/main.js run regression.sorobox.json --check
```

For a trusted CI job with prepared workers, pin the reviewed JSON in version control and run

```sh
node dist/cli/main.js run regression.sorobox.json --offline
```

A successful rerun reports `state: passed`, `cleanup: Complete` and zero upstream attempts. Missing evidence or a different result fails the job. For the recorded testnet failure, run `node dist/cli/main.js run web/public/failed-tx.sorobox.json --offline`. The fixture contains ledger 6,477,628 and event diagnostics. New captures outside the 32-ledger window use reproduction-time reads. With only Compose and no local build, use `npm run judge:demo -- --require-worker regression.sorobox.json`.

## Testnet deployment

Deployment is a separate, local CLI action. It takes the fixed WASM and the exact regression export. The default fixture path is `regression.sorobox.json`. Run a dry verification first.

```sh
node dist/cli/main.js testnet deploy --wasm ./fixed.wasm --source-env SOROBOX_TESTNET_SECRET
```

A dry verification uses no signing credential. It compares the candidate bytes with the fixture and requires a complete offline replay. Review its digest and your constructor arguments. The testnet vault candidate has no constructor. The separate private fixture in `fixtures/private-deposit.sorobox.json` requires `--initial 100`, which the command supplies automatically. For another contract pass the constructor flags after a separate `--`. Constructor behavior on a new deployment can differ from an in-place comparison against captured storage.

For an intentional public deployment only, provide a funded **testnet-only** seed through the local `SOROBOX_TESTNET_SECRET` environment variable and add `--submit` before the constructor separator. Never paste credentials into the command line. Clear the environment variable afterward. Deployment is disabled in CI. The child Stellar CLI receives the seed through its environment, a fixed testnet RPC URL and network passphrase, and a temporary copy of the verified bytes with optimization disabled. It can broadcast more than one transaction. After deployment, SoroBox checks the returned contract's executable digest through the read-only client. If confirmation fails, inspect testnet before retrying to avoid duplicate submissions.

## Exit codes

New workflow commands (`init`, `build`, `test`, `report`, version `compare` and `bundle`) use these exit codes:

| Code | Meaning |
| --- | --- |
| `0` | Complete success, including a successful report conversion. |
| `1` | Assertion, case or policy failure; a bundle replay mismatch or incomplete cleanup. |
| `2` | Invalid configuration, manifest, argument, path, digest, suite selection or untrusted build workspace. |
| `3` | Missing capability, missing toolchain/dependency, infrastructure failure, timeout or inconclusive/unevaluable evidence. |
| `130` | Interrupted or cancelled build or replay. |

Older commands (`checkpoint1`, `live`, `cleanup`, `backup`, `run`, `capture`, `fixture`, `history`) keep their existing interfaces and failure behavior. Check the exit status before consuming a report.

## Initialize a manifest

```sh
node dist/cli/main.js init --root . --name deposit-checks
```

`init` creates `sorobox.json` in an existing directory and never overwrites an existing manifest; a second `init` exits `2` with `MANIFEST_EXISTS`. It prints the created manifest as JSON. `--root` defaults to the current directory.

The manifest format is `sorobox-manifest` version 1. It pins repository-relative forward-slash paths and SHA-256 digests for contracts, scenarios, suites and fixtures; local grants, credentials, generated output and absolute or traversal paths are rejected. A manifest is limited to 256 KiB and must not contain a secret seed.

This deposit example explicitly permits testnet reads for fresh private workers. The default manifest created by `init` requires offline captures.

```json
{
  "format": "sorobox-manifest",
  "version": 1,
  "name": "deposit-checks",
  "contracts": {
    "deposit": {
      "name": "deposit",
      "crate": "sorobox-deposit",
      "current": "v1",
      "baseline": "v1",
      "versions": {
        "v1": {
          "label": "v1",
          "artifact": {
            "path": "contracts/wasm/sorobox_deposit.wasm",
            "sha256": "2ee2be87b10a3cffa7e32da43d2736a804108fb44a2b72522f723d37b4550823"
          }
        }
      }
    }
  },
  "scenarios": [
    {
      "id": "7d0e6a52-6c17-4a1e-9a3e-6f2f5a9b1c01",
      "path": "fixtures/suites/deposit-scenario.sorobox.json",
      "sha256": "446bacaaca59ab365fb618979ae3eef0794acbdc4eea349283ab794e96dda3ac",
      "revision": 1
    }
  ],
  "suites": [
    {
      "id": "deposits",
      "path": "fixtures/suites/deposits.suite.json",
      "sha256": "f738374f3bea2bdde911ae1650cd91d16161468e477199fbb8a3eb1a892aa3da",
      "revision": 1
    }
  ],
  "fixtures": [],
  "backend": { "offline": false, "protocol": 30, "authorizationMode": "trusted-local" },
  "policy": {
    "version": 1,
    "failOnNewFailures": true,
    "allowChangedAssertions": false,
    "allowChangedOutputs": false,
    "allowStorageChanges": false,
    "allowAuthChanges": false,
    "budgets": {
      "fee": { "absolute": "1000", "percent": "10", "unit": "stroops" },
      "cpuInsns": { "absolute": "1000000", "unit": "instructions" },
      "memBytes": { "percent": "5", "unit": "bytes" }
    }
  }
}
```

`fixtures/suites/README.md` explains the five-row deposit matrix: contract errors `1` NegativeAmount, `2` ZeroAmount and `3` InsufficientBalance. Contract `deposit` is an optional local Cargo mapping for `build`; `compare --versions` requires two pinned labels in `contracts.<name>.versions` (add a second version with its own pinned artifact and digest). Every scenario and suite pin must match both its digest and, when given, its `revision`.

## Capture once and replay in the browser

1. Open **Test suites** in the sandbox. For the example, import `fixtures/suites/deposits.sorobox.json` as a project first.
2. Select **Capture testnet reads** and run all five cases. Each worker records the reads needed by its case. Contract writes stay on that private worker.
3. Select **Offline replay** and run the same rows. The latest matching captures supply the reads. Missing inputs stop the job. A missing ledger observation during execution fails that case without a network fallback.
4. Use **Test a build** to select a local deployment alias and exact WASM. Offline candidate runs use the matching baseline capture for each case. The private worker can initialize the selected local code digest as absent if its ledger key is missing from the capture. All other missing keys stop replay. The saved scenario and version pointers stay unchanged.
5. Open **Review candidate** on the completed offline candidate job. Pick the passing offline baseline from step 3 and select **Check release**. Both jobs must cover every case in the same suite revision with the same per-case capture hashes. Download the review to keep the exact policy findings and input pins.
6. Export the JSON reports. **Compare suite reports** runs the strict comparison locally with no budget thresholds. Select equivalent case sets and sources. Use the CLI for a manifest budget policy or an explicit version comparison.

For a teammate, export the project with its fixtures. Current scenarios and prior revisions pinned by saved suites travel together even when you omit reports. To reproduce one result, share its pinned bundle from **Inspector**.

For CLI replay, choose **Download capture** for each case. Copy the files into your repository and add one entry per file to `fixtures` in the manifest. Set `id` to the fixture's own `id`, `path` to its repository-relative filename and `sha256` to the SHA-256 of the entire downloaded file. Set `backend.offline` to true or pass `--offline` on `test` or version `compare`. The flag always wins. Use the same project, actor addresses, pinned scenario revision, resolved calls and build.

The qualified profile is `protocol30-private-fork`. An incompatible protocol or authorization mode stops before allocation. Signed captures need explicit signer rebinding through individual fixture or bundle replay. Automatic suite replay cannot reuse signing keys from previous jobs.

### Choose case isolation

**Case isolation** saves a new suite revision. The JSON field is `policy.isolation`.

- **Fresh** (`fresh`) starts a private worker and deploys independently for every case. Use this for capture, offline replay and relay faults.
- **Checkpoint** (`checkpoint`) deploys once for each suite entry in a live job. Before any case steps, SoroBox hashes the deployed state. Subsequent cases import that checkpoint into new workers and verify the plan and code identities. Every case executes its own setup, body and teardown. Check the checkpoint hash next to each result. Different entries, retries and new jobs have separate seeds. Temporary signing identities stay in process for the entry. Uncached relay reads can still observe testnet changes.

### Compare two builds in the browser

Import `fixtures/suites/upgradeable-scenario.sorobox.json` as a project. In **Contracts**, pin the two bundled WASMs as versions of the same logical contract. Open **Compare interfaces and behavior**, choose the version scenario and select **Run A/B replay**. The example has the same interface and changes the return value of `version` from 1 to 2. To run this example as a suite, import `fixtures/suites/upgradeable.suite.json` from **Test suites** and follow the capture steps above.

SoroBox captures version A first, then replays both versions offline against the same recorded reads, deployment salts, actor identities and clock. Temporary signing keys exist only during this operation. The result links to both runs, the baseline capture and the first changed step. Live relay faults require independent runs and block a controlled verdict. A capture can contain observations from multiple ledgers. Each replay uses the same observations.

**Review** means behavior changed. **Hold** means the candidate failed execution or cleanup. **Blocked** means the evidence cannot support a verdict. A pass applies to this scenario or suite with its selected inputs. Use a separate policy for resource budgets.

In **Inspector**, select a timeline step to see observed simulation calls in order. Only complete host call and return pairs produce a tree. A missing or incomplete trace shows its reason and any ordered events available for that step.

## Run and compare tests

```sh
# Run the pinned suite. With one manifest suite, --suite is optional.
node dist/cli/main.js test --suite deposits --format text

# Run one case (repeat --case to select more) and save a machine report.
node dist/cli/main.js test --suite deposits --case deposit/one --format json --out artifacts/reports/one.json

# Compare against a reviewed baseline using manifest policy and write JUnit.
node dist/cli/main.js test --suite deposits --baseline artifacts/reports/baseline.json --format junit --out artifacts/reports/current.xml

# Convert an existing report without changing its recorded verdict.
node dist/cli/main.js report artifacts/reports/one.json --format junit --out artifacts/reports/one.xml

# Compare two existing reports (original two-file interface).
node dist/cli/main.js compare artifacts/reports/baseline.json artifacts/reports/current.json

# Run the same suite against two pinned contract versions from fresh private states.
# The repeatable --versions flag takes one label per occurrence.
node dist/cli/main.js compare --contract deposit --versions v1 --versions v2 --suite deposits --alias vault
```

- `test --suite <id|path>` accepts a manifest suite ID or a reviewed relative suite path. `--case` accepts a case ID or `entry/case` key and is repeatable. `--root <dir>` selects the repository (the CLI searches upward for `sorobox.json`). The report includes suite revision, plan digest, profile, provenance, case results and policy when a baseline is supplied.
- Version `compare --contract <name> --versions <a> --versions <b> --suite <id|path> [--alias <alias>] [--root <dir>] [--format json|text]` loads both version artifacts from the manifest, verifies their digests, runs both cases on clean private states and reports the policy verdict plus comparison metadata. Pass `--alias` when a scenario deploys more than one contract and the target is not unique. The repeatable flag also accepts two space-separated labels (`--versions <a> <b>`); the usage text abbreviates the two label occurrences that way.
- `report <result.json> --format junit|json|text [--out <file>]` converts a `sorobox-report` v1 file. Conversion succeeds with exit `0` and retains the input verdict; invalid report formats or versions exit `2`. JUnit emits one testcase per case, assertion/policy failures as `<failure>`, infrastructure/blocked cases as `<error>`, skipped cases with a reason, sanitized XML text and SoroBox properties.
- A report requires worker prerequisites for actual execution. The current CLI executes through the pinned private Protocol 30 Fork. The manifest `backend` block records offline/protocol/profile requirements (`offline` defaults to true, and validation warns if it is false); it does not fetch plans, add public writes or make a missing prerequisite available. The credential-free CI smoke does not start a worker.

### Policy and budgets

Manifest `policy` is version 1 with these defaults: `failOnNewFailures: true` and all `allow*` flags `false`. When a baseline is supplied, the CLI compares cases and reports:

- New failed cases, changed assertions, changed outputs/execution evidence, unexpected storage changes, authorization/signer changes, missing evidence and incomparable reports.
- `allowChangedAssertions`, `allowChangedOutputs`, `allowStorageChanges` and `allowAuthChanges` can explicitly permit the corresponding review-only differences. Explicit version comparisons permit a change of contract digest at the same deployment alias. Missing runs, removed cases, disjoint case sets and changed call identities prevent a passing comparison. Use matching case selections in each report.
- Budgets for `fee` (unit `stroops`), `cpuInsns` (unit `instructions`) and `memBytes` (unit `bytes`). Each rule requires at least one of `absolute` (non-negative integer string) or `percent` (non-negative decimal string, up to six decimals), plus the explicit matching `unit`; implicit unit conversions are rejected. Budgets are evaluated per case from exact summed non-skipped simulation metrics with exact integer/rational arithmetic. Equality at the limit is allowed.
- A missing metric is `unevaluable` (`3`), not zero. A zero baseline makes a percent-only rule `unevaluable`; add an explicit absolute limit. Fees and resource values are simulation estimates, not final public network fees.

Policy failure exits `1`; unevaluable or incomparable evidence exits `3` when no failure takes precedence. Review baseline updates like any other code change.

## Build a trusted local contract

`build` discovers a Cargo workspace and requires explicit trust for the exact configuration before running Cargo. Build scripts and procedural macros execute local code, so review the reported files first.

```sh
# Prints the reviewed configuration digest and file list, then exits 2 (untrusted).
node dist/cli/main.js build --contract deposit --json

# Approve that exact digest and build into isolated output/data directories.
node dist/cli/main.js build --contract deposit \
  --approve <configuration-digest> \
  --data .sorobox/data \
  --target-dir .sorobox/target \
  --out artifacts/deposit.wasm \
  --json

# Also register a local version record only when the verified bytes changed.
node dist/cli/main.js build --contract deposit \
  --approve <configuration-digest> --data .sorobox/data \
  --target-dir .sorobox/target --register --json
```

Changing a manifest, lockfile or toolchain configuration changes the digest and requires a fresh approval (`CONFIGURATION_CHANGED`, exit `2`). `--register` stores a local version record only when the WASM bytes differ; it does not edit `sorobox.json` or move `current`/`baseline` pointers automatically. `--cargo <path>` selects a Cargo binary, `--timeout-ms <n>` bounds the build, and missing toolchain/dependencies exit `3`. Keep grants, build state and target output outside version control; `--trust-store <file>` overrides the local grant store.

## Offline debug bundles

A debugging bundle (`sorobox-debug` v1) packages a redacted failure record with pinned artifacts, scenario revision, expected failure location and state predicates, actor/backend requirements, omissions and a content hash. Import never executes anything.

```sh
# Export from a saved run or a sorobox-report (optionally with a matching captured fixture).
node dist/cli/main.js bundle export \
  --run artifacts/reports/current.json \
  --project project.sorobox.json \
  --out artifacts/bundles/failure.bundle.json

# With a matching fixture, a replayable bundle can be tried:
node dist/cli/main.js bundle export \
  --run artifacts/reports/current.json \
  --project project.sorobox.json \
  --fixture fixture.json \
  --mode replayable \
  --name "deposit failure" \
  --out artifacts/bundles/failure.bundle.json

# Validate and inspect the manifest, redactions, omissions and compatibility.
node dist/cli/main.js bundle preview artifacts/bundles/failure.bundle.json --format text

# Import as a copy and replay with upstream reads denied.
node dist/cli/main.js bundle replay artifacts/bundles/failure.bundle.json --data .sorobox/debug-data

# Signed bundles exclude private keys and require explicit signer rebinding; replay is labelled derived.
node dist/cli/main.js bundle replay artifacts/bundles/failure.bundle.json --rebind-signers

# An evidence-only bundle can be previewed and imported for review, but cannot execute.
```

- Modes are `replayable`, `derived` and `evidence-only`. `export` defaults to `replayable` when a fixture is supplied and `evidence-only` otherwise; an explicit `--mode replayable` requires the exact fixture pinned in the selected report. A signed source or material redaction produces a `derived` bundle. A derived copy without a fixture can be branched for a fresh run and cannot replay offline. A replayable preview needs an included fixture, an unsigned source, no material redaction and compatible capabilities. `--case <key>` chooses a report case when the input is a machine report.
- `replay` validates every record digest and canonical manifest hash before import. It checks the recorded failure location/error/predicates and exits `0` only when `matchedExpected` and cleanup is `Complete`; mismatches exit `1`. `EVIDENCE_ONLY_BUNDLE`, `SIGNER_REBIND_REQUIRED`, missing capabilities or worker/fixture infrastructure failures exit `3`. `--out <file>` writes the result JSON.
- Bundles are bounded to 32 MiB, 64 records, 16 MiB per record and 16 artifacts of 1 MiB each (plus depth/string limits). Secrets, tokens, URLs, private paths, worker identities and trust grants are redacted. A digest detects corruption; it does not authenticate the sender. Review before sharing and only replay files from a trusted source.
- The same workflow is available in **Inspector → Share failure** and the Import debugging bundle panel. Import creates a copy in the project; it never starts a worker or executes code.

## CI and safety notes

`.github/workflows/checks.yml` separates untrusted validation from trusted runners:

- On pull requests and pushes to `main`, the untrusted `local-checks` job runs `npm ci`, `npm run check`, `npm run build`, `npm test` (including the fixture/collection catalog, manifest/policy/report, suite, debug-bundle, version/migration and CLI tests), the desktop backend tests, an offline CLI smoke (`help`, `init`, `fixture inspect`, `history validate`) and public browser tests. It uses no credentials, Docker worker, testnet write or release secret.
- The untrusted `offline-replay` job runs selected offline fixture, history, backup, update, authorization, wallet, local API, Reflector read-only and integrations tests plus offline smokes. Sanitized failure artifacts are uploaded on failure.
- `trusted-worker-tests` runs only on `main` pushes or manual dispatch (with the opt-in input); real Docker workers, presets, signed fixture capture and the full browser suite stay there. `full-compatibility` and read-only `read-only-testnet-smoke` are manual dispatch only. `release-signing` is manual, `main`-only, uses the protected `release` environment and signs update metadata; it never publishes, tags or pushes.
- The workflow has read-only `contents: read` permissions and existing action pins are preserved. No CI job performs a public mutation or publishes a release. A hosted GitHub Actions run of this workflow has not yet been verified from this checkout; local YAML parsing and local tests are not hosted evidence.
- Keep secrets, seed phrases, API keys and reusable signed payloads out of manifests, projects, reports, bundles, logs and CI artifacts. Public testnet Trustless Work signing/submission remains disabled and needs fresh explicit approval plus dedicated identities/credentials; no public write is authorized by this workflow.
