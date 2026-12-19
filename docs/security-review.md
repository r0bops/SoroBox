# SoroBox security and reliability review

Reviewed the local working tree based on `a4380e3` on 18 December 2026. The review covered the Vite app, loopback APIs, WASM inspection and storage, private workers, read relay, scenarios and fixture workflows. Live runs used isolated data, Docker workers and the host read relay to Stellar Testnet.

## Changes after the review

The Protocol 30 Playground worker adds opt-in source signature verification. It checks the testnet transaction envelope and enforces authorizations for one temporary actor. The trusted mode described below remains the default. Verify wallet credentials, account thresholds and network transaction admission separately. The [desktop development shell](desktop.md) has a separate storage profile and per-launch token. These additions postdate the review.

## Trust boundaries

Use SoroBox on a trusted development machine with a private workspace. Open the URL on `127.0.0.1` and keep the port local. Host, Origin, fetch metadata and session checks limit what browser pages can do. Other processes running under the same account can still access local files and send requests. The Stellar CLI parses uploaded files on the host. Use public addresses and test data only.

The fork runs with trusted-local authorization. Successful applies can demonstrate state transitions, rollback and contract checks. They cannot establish that a real network would accept a signature or reject an unauthorized transaction. The Rust fixtures include deliberately open setup and state-changing methods for testing. Keep them off production networks.

## Fixes and regression coverage

| Area | Behavior after the fix |
| --- | --- |
| Browser and API | Loopback requests must match the listener host and port. Requests with foreign origins or cross-site metadata are refused on reads as well as writes. Mutation routes require an explicit matching Origin. Responses prevent framing and content sniffing. |
| Uploads and catalog | Upload reads have a deadline and inspections have a concurrency limit. The CLI receives a restricted environment. A bounded file read checks the expected size, digest and WASM module. Stale or damaged interface records are rebuilt from verified bytes or kept unavailable. Re-uploading a matching file repairs damaged storage. |
| Persistence | Local SQLite files use owner-only access. Linked database files and symlinked WASM files are rejected. Interface checksums detect accidental corruption. A user who can rewrite local data is still trusted. |
| Typed calls | Nested JSON, expanded contract types and dynamic return values have size and depth limits. Ambiguous references are rejected. Invalid JSON stays editable and cannot silently become a default argument. |
| Sessions | Deployment plans are checked before loading artifacts. Replaying a saved scenario restricts operations to that plan. Replacing a saved environment requires review. |
| Relay | Only the four required read methods and their expected parameter shapes pass. Upstream responses are bounded while streaming, matched to the request ID and checked for a JSON-RPC result or error. Disconnects and deadlines cancel outstanding reads. |
| Cleanup | Worker teardown checks ownership labels and removes resources by full Docker ID. Docker inspection failures no longer count as proof of removal. The CLI reports removal failures. |

## Verification

| Check | Result |
| --- | --- |
| npm audit | Zero reported advisories across 91 dependencies |
| TypeScript checks, production build and Node tests | Passed, 39 tests |
| Locked Clippy check for wasm32v1-none | All four fixture crates passed with warnings treated as errors |
| Checkpoint 1 | 30 checks passed, including worker isolation, write denial and teardown |
| Browser | 19 standard Playwright cases passed. The opt-in live case also passed in a separate run, including Add and Sum deployment, vector simulation and replay. |
| Private sandbox | All five presets passed. The smoke suite verified cancellation, expiry, state isolation, reset, replay and stopping after a failed assertion. |
| Full compatibility | 361 passed, 41 expected rejections, 7 blocked, 0 unexpected failures. Cleanup completed. |

The generated evidence stays local. Look under `artifacts/compatibility/2026-12-18T19-13-32-933Z-ba67e3/` for the per-fixture report. The checkpoint evidence is in `.cache/security-stage1-kY7Uvn/artifacts/checkpoint1/`. The build, smoke and browser logs are in `.cache/security-{final,smoke,web,web-final}.log`.

### Repeat the checks

Run from the repository root after following the [setup instructions](../README.md) and preparing [the compatibility fixtures](stage-3/README.md). Use a separate checkout for Checkpoint 1 if you need to preserve the latest report. The live checks require Docker, the pinned fork and Testnet read access. Playwright needs Chromium installed or `CHROMIUM_PATH` set.

```sh
npm audit
npm run check && npm run build && npm test
cargo clippy --locked --workspace --manifest-path contracts/Cargo.toml --target wasm32v1-none -- -D warnings
npx playwright test --workers=2
export SOROBOX_RELAY_TRANSPORT=host
npm run checkpoint1
SOROBOX_LIVE_WORKER=1 npm run test:presets
npm run smoke:playground
SOROBOX_LIVE_WORKER=1 npx playwright test tests/stage3-live.spec.ts
npm run test:compatibility -- --concurrency 2
```

## Live compatibility limits

The full compatibility command returned exit code 1 because it treats blocked checks as incomplete. All 27 fixture records were evaluated. The catalog accepted 23 modules, including one with only a host callback. The other 22 exposed 203 callable signatures. Signature inspection alone does not exercise each function.

| Fixtures | Checks still blocked | What would qualify them |
| --- | --- | --- |
| 01c | Normal host budget exceeded | A workload that fits the normal budget, or a separately reported diagnostic budget run |
| 04a, 07a, 07e | Signature enforcement and host-driven account authorization | An enforcing backend with ephemeral test credentials and negative authorization cases |
| 07b, 07c, 07d | Protocol 26 and 28 runtime behavior | A qualified host for each protocol. The pinned Fork 0.9.5 host supports up to Protocol 25. |

## Review limits

The npm advisory check covers the installed JavaScript dependency tree. Clippy checks the workspace fixture sources. This review does not certify third-party WASM, Rust dependency advisories, Docker image contents, the local OS or production readiness.

Reference material includes the OWASP guidance on [request origins](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) and [uploads](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html), and the [Docker Engine security overview](https://docs.docker.com/engine/security/).
