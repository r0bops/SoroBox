# Example files and reproducible commands

Run commands from the repository root after `npm run build`.

## Offline fixture replay

`fixtures/examples/add-sum.fixture.json` is a real captured Add + Sum fixture
(scenario, pinned WASM, upstream observations with provenance, explicit absent
keys and ledger range). It replays with upstream reads denied:

```sh
node dist/cli/main.js fixture inspect fixtures/examples/add-sum.fixture.json
node dist/cli/main.js fixture validate fixtures/examples/add-sum.fixture.json
node dist/cli/main.js run fixtures/examples/add-sum.fixture.json --offline
```

For a signed fixture, add `--rebind-signers` or confirm the new identities in
Integrations. The worker generates new temporary signers. A new signer can
change the contract addresses derived from it. Rebinding carries forward
only recorded absences for those synthetic identities. Existing balances,
authorization and external state are never reassigned. Missing dependencies
still stop replay. Use actor and deployment references in the scenario.

Compare two reports from the CLI with the same build and fixture.

```sh
node dist/cli/main.js run fixtures/examples/add-sum.fixture.json --offline > first.json
node dist/cli/main.js run fixtures/examples/add-sum.fixture.json --offline > second.json
node dist/cli/main.js compare first.json second.json
```

The comparison displays changes to resolved addresses even when a rebound
scenario produces the same assertion results.

## Capture and deliberate recapture

Prepare a scenario project (for example `artifacts/examples/Add-and-Sum.sorobox.json`)
and Docker/Fork prerequisites, then:

```sh
SOROBOX_RELAY_TRANSPORT=host node dist/cli/main.js capture \
  artifacts/examples/Add-and-Sum.sorobox.json --out /tmp/add-sum.fixture.json
SOROBOX_RELAY_TRANSPORT=host node dist/cli/main.js capture \
  artifacts/examples/Add-and-Sum.sorobox.json --out /tmp/add-sum-v2.fixture.json \
  --parent /tmp/add-sum.fixture.json
node ops/fixture-smoke.mjs
node ops/fixture-smoke.mjs --signed
```

The smoke uses the bundled Add + Sum scenario by default, captures a fresh fixture, runs two offline replays in separate empty
profiles, compares deterministic output, proves zero upstream attempts via
transport counters, and checks precise miss/corruption/version/legacy errors.

## Local historical dataset

`fixtures/examples/reflector-history.json` contains a synthetic dataset for testing the local reader at ledgers 100 and 101. The commands below inspect records only. They do not run contracts against historical Stellar state.

```sh
node dist/cli/main.js history validate fixtures/examples/reflector-history.json --from 100 --to 101
node dist/cli/main.js history inspect fixtures/examples/reflector-history.json
node ops/history-smoke.mjs
```

For older ledgers, configure the [pinned archive](../connected-history.md)
and run `sorobox history compare-archive reference.json LEDGER CONTRACT`
against independently recorded inputs. Entries remain provider-attested. Mixed-height fixtures are rejected by
`assertSingleLedgerHistory` with `MIXED_HEIGHT_INPUT`.

## State, clock and private overrides

```sh
SOROBOX_RELAY_TRANSPORT=host node ops/state-smoke.mjs
node ops/ttl-smoke.mjs
```

`ops/state-smoke.mjs` drives the real Statebox contract through balance 80,
durable checkpoint, branch to 95, backend restart, restore of 80, a different
branch change, native XLM and contract-storage overrides with restore points,
and a guarded target ledger/time advance. Run
`SOROBOX_ASSERT_RENT=1 node ops/environment-smoke.mjs` to verify expiry,
extension, explicit restoration and rent estimates on the patched private worker.
The TTL smoke checks conservative offline defaults without contacting testnet.

## Signing and integrations

```sh
node ops/auth-smoke.mjs
node ops/reflector-live-smoke.mjs   # read-only testnet simulation; no transactions
node ops/trustless-smoke.mjs        # local fixture + disabled public gate
```

Trustless Work public testnet writes require dedicated testnet identities, a
backend-only API key, verified current API/ABI and separate explicit operator
approval. No seed phrases or signing keys belong in workspace files, logs or
this repository. Signing/submission remains off.

## Desktop package and updates

```sh
npm run desktop:package
TMPDIR="$PWD/artifacts/tmp" node ops/desktop-package-smoke.mjs artifacts/desktop/SoroBox-0.1.0-linux-x64.tar.gz
node ops/update-smoke.mjs
node ops/release-sign.mjs --artifact artifacts/desktop/SoroBox-0.1.0-linux-x64.tar.gz \
  --version 0.1.0 --channel beta --out artifacts/desktop/update.test.json --generate-test-key
```

Production signing requires `SOROBOX_RELEASE_SIGNING_KEY` (a protected key path)
with the matching `SOROBOX_RELEASE_PUBLIC_KEY` and `SOROBOX_RELEASE_KEY_ID`.
The tool emits metadata locally and never publishes. Test trust roots use a `test-` key ID and are rejected by production
verification. Native Windows packaging/testing is gated by
`desktop/WINDOWS-TESTING.md`.
