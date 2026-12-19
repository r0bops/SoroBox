# Testing a contract in SoroBox

The [local guides](http://127.0.0.1:5191/docs) cover the interactive workflow. This checklist describes which evidence to keep when reviewing a contract change.

## Reproduce a result

1. Start the [private Playground](http://127.0.0.1:5191/sandbox/playground). Choose **Load bundled example** on an empty project to try a captured oracle observation. For your own contract, use **Upload WASM**, or open an existing copy in **Files** and choose **Use as contract**. Compare the SHA-256 digest with the intended build.
2. Choose the environment, actor and contract. Give each deployment a unique alias. Draft a scenario with **Build scenario** before launching a worker, or start one to experiment interactively.
3. Read a baseline. Simulate a change, check the target and arguments, then apply privately and read again. A successful simulation alone leaves the private state unchanged.
4. Test the failure path. Select **Expect a contract rejection**, then simulate the invalid call. Save the expected failure and assert that a subsequent read still returns the baseline. A role check and a wallet signature check answer different questions.
5. Save the ordered steps. Use **Export scenario JSON** to include only the pinned dependencies, the environment snapshot and the saved test. Review the JSON and embedded WASM before sharing or running it. **Import project** restores a separate editable copy.
6. Verify the file on a second checkout with the same tools. After building SoroBox, validate the plan with the Stellar CLI, then replay on a new private worker.

```sh
node dist/cli/main.js run test.sorobox.json --check
node dist/cli/main.js run test.sorobox.json > result.json
```

Check the exit status before consuming the report. A failed step or incomplete cleanup fails the command. Archive the scenario file, SoroBox revision and result together. Relay diagnostics go to stderr during host reads. Worker setup needs Docker and public testnet read access.

## Interpret the evidence

| Question | Evidence to review | Limit |
| --- | --- | --- |
| Did the expected program run? | Deployment alias, WASM digest and **Verify code identity** | A saved public address alone cannot reproduce deployed state. |
| Did a write change the expected balance? | Storage writes, receipt and two matching reads with the same actor, method and arguments | The resource footprint identifies accessed keys. It does not show before and after values for every key. |
| Who must authorize a call? | Requested authorization entries and nested invocations when provided | Trusted-local execution does not test cryptographic signature enforcement. |
| Did an event fire? | Decoded event topics and data with the original XDR when provided | Optional fields can be absent or truncated. A missing event list is inconclusive. |
| What happens later? | In an interactive session, use **Advance ledger**, inspect **Runtime**, and issue a fresh read | Relative advances replay and invalidate previews. Storage expiry and archival need separate verification. |
| Can someone else repeat it? | Export one scenario or the complete project and replay it from scratch | A view link only selects existing local data. Project exports omit running workers and live ledger state. |

## Verification scope

The [GitHub workflow](../.github/workflows/checks.yml) checks types, the production build, selected backend tests and browser navigation without executing contracts from pull requests. To run the broader suite locally, follow the [development checks](../README.md#development-checks). The worker tests use a separate server and disposable projects.

```sh
SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host npx playwright test tests/stage3-live.spec.ts tests/workflow.spec.ts --workers=1
```

Host reads require Linux and a local Docker daemon. Omit the transport override for the Docker relay. The command covers Add + Sum, escrow, the oracle, interactive ledger advances and CLI replay of an exported scenario.


## Protocol 30 verification

Run `npm run setup` after updating from the original worker. The Playground build applies [the worker patch](../ops/fork30/worker.patch) to a clean archive of the pinned source and uses the checked-in lockfile. Stage 1 remains separate.

- Run `npm run smoke:roadmap` to test temporary source signatures, missing signatures, a wrong signer, before and after storage, checkpoint restore and ledger replay. Use actor references for signed runs. A new session has new public addresses. The worker enforces the authenticated source's invocation tree. It does not model account thresholds, transaction admission rules or smart wallet credentials.
- Run `npm run smoke:testnet` to fetch Reflector from testnet, check the code digest and read decimals in a private fork. Testnet must be reachable. Uncached keys are fetched at current values, including after checkpoint restore.
- Run `npm run test:compatibility -- --id 04a,07a,07b,07c,07d,07e` for signed transfers, upgrades, migration and wallet protection checks. This command exits nonzero with the unsupported wallet credentials listed as blocked. The V1 operator needs the manager and migrator roles before migrating balances to V2.
- Inspect **State changes** after applying a write. The viewer bounds the report to 128 keys and about 128 KiB of decoded values. Larger entries show SHA-256 digests. A checkpoint retains the worker's cached entries and private changes, clock, receipts, deployments and run steps in memory. Large checkpoints can be refused. Keep up to four at once and export scenarios for longer-term use.
- Use the delete controls on the resource lists to remove saved artifacts, environments, scenarios and reports. Remove dependent records first. Deletion is manual. The project export excludes live workers and checkpoints.

See the [desktop development guide](desktop.md) for the isolated app profile and WSL setup.
