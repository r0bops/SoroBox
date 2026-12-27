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

## Historical compatibility limits from December 18

The full compatibility command returned exit code 1 because it treats blocked checks as incomplete. All 27 fixture records were evaluated. The catalog accepted 23 modules, including one with only a host callback. The other 22 exposed 203 callable signatures. Signature inspection alone does not exercise each function.

| Fixtures | Checks still blocked | What would qualify them |
| --- | --- | --- |
| 01c | Normal host budget exceeded | A workload that fits the normal budget, or a separately reported diagnostic budget run |
| 04a, 07a, 07e | Signature enforcement and host-driven account authorization | An enforcing backend with ephemeral test credentials and negative authorization cases |
| 07b, 07c, 07d | Protocol 26 and 28 runtime behavior | A qualified host for each protocol. The pinned Fork 0.9.5 host supports up to Protocol 25. |

## Review limits

The npm advisory check covers the installed JavaScript dependency tree. Clippy checks the workspace fixture sources. This review does not certify third-party WASM, Rust dependency advisories, Docker image contents, the local OS or production readiness.

Reference material includes the OWASP guidance on [request origins](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) and [uploads](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html), and the [Docker Engine security overview](https://docs.docker.com/engine/security/).


## Review update · 20 December 2026

New local surfaces were reviewed with regression tests:

| Area | Boundary and evidence |
| --- | --- |
| Offline fixtures | Versioned manifest validates canonical hashes, bounded size/count/nesting, base64/digest/XDR, canonical params, secret seed rejection and network identity. Offline relay has no upstream URL, exposes only four validated read methods over a private Unix socket, fails closed on misses/conflicts and reports zero forwarded/upstream attempts. `src/core/fixture.test.ts`, `ops/fixture-smoke.mjs`. |
| Capture relay | Existing Docker/host relay allowlist, bounded bodies/responses, redirect refusal and Host/Origin/session checks are unchanged; capture writes only validated successful results to the run audit directory. |
| Durable checkpoints | Worker export/import validates schema, XDR, 20,000-entry/16 MiB/2,000-receipt bounds before mutation; SQLite content hash detects corruption; quotas and referenced-checkpoint deletion guards apply; fresh-worker restore is atomic with cleanup on failure; signed checkpoints require explicit rebinding. |
| Overrides | Server-side validation restricts targets to active contracts/actors, validates ScVal/LedgerKey XDR and canonical integer bounds, requires preview token + revision + explicit apply, saves restore point first, verifies post-state, marks provenance local-only and records ordered history. |
| Historical datasets | Strict schema/hash/continuity/header validation, bounded entries, mixed-height fixture rejection; connected provider disabled with documented requirement. |
| Collections | Declarative manifests reject unknown operations, network changes, secrets and invalid pins; installation only copies metadata and registers trusted pinned artifacts; repeated installs require explicit choice before replacing edits; removal blocked while referenced. |
| Authorization and trustless gate | Test keystore keeps ephemeral keys in memory and never serializes secrets; signing plan separates modeled checks from host enforcement; Trustless Work API client pins origin, uses no redirects, bounded responses, backend-only key, fixed testnet RPC, explicit review/approval and disabled-by-default gate. No mainnet path. |
| Desktop | Preload exposes minimal IPC; main validates sender frame origin/webContents/frame, project ID/path/header allowlists; support report redacts home paths, secret patterns and launch tokens; single-writer profile lock checks PID liveness and releases on shutdown; packaged backend rejects requests without the per-launch token. Folder grant/build/watch IPC validates grant IDs, relative source paths, contract names and reviewed configuration digests; builds execute only trusted workspaces in isolated `userData` targets and stop on revocation/configuration change. |
| Updates and backups | Ed25519 signed metadata checks trusted publisher keys, production rejection of `test-` trust roots, channel/platform/arch/version/backend/protocol and artifact digest/size; staging is inert until explicit activation with rollback. Backup uses `VACUUM INTO` after integrity check, safe relative paths, digest/size checks and atomic restore. Desktop scheduled backups (6h, startup if >24h old, retention 7) exclude runs/locks/sidecars/browser files; restore validates digests/SQLite integrity before writing, always creates a new sibling profile by default and leaves the active profile untouched; replacement requires explicit CLI `backup restore --replace` with the app closed. |
| Manifest, build trust and CLI | `sorobox-manifest` v1 rejects absolute/traversal/symlink-escaping paths, local/generated locations, future versions, oversized/nested objects and secret seeds; all artifact/scenario/suite/fixture pins are SHA-256 checked. `sorobox build` requires explicit approval of the reviewed Cargo configuration digest, executes with a fixed argument vector in an isolated target, bounds diagnostics/time/output, cancels process trees, and registers only verified changed bytes without moving pointers. |
| Suites, versions and reports | Suite files are bounded to 1 MiB and parsed with exact numeric lexemes and explicit typed bindings/expectations; each case uses isolated fresh state. Regression policy uses exact integer/rational arithmetic, fails closed on missing evidence/zero-baseline percentage comparisons, and keeps unknown/future versions rejected. JSON/JUnit/text serializers sanitize labels/XML and preserve verdicts; report conversion never rewrites input. |
| Debug bundles | `sorobox-debug` v1 is bounded to 32 MiB, 64 records, 16 MiB/record, 16 artifacts and 1 MiB WASM; canonical hashes cover manifest and every record; secrets, URLs, private paths, worker identities and trust grants are redacted. Import never executes, replay denies upstream reads, signed replay requires explicit signer rebinding, and evidence-only bundles cannot execute. Digests detect corruption, not sender identity. |
| New local routes and UI | `/api/playground/readiness` and `/api/playground/examples` are GET-only with host checks; suites/bundles routes require origin, session and content-type checks, `POST /suites` is limited to 1 MiB and `POST /bundles` to 32 MiB. UI sections Test suites, Inspector, Snapshots and Comparisons reuse bounded project-scoped APIs; onboarding's five paths never start a worker automatically. |
| Collections | Eight bundled manifests reject unknown operations, network changes, secrets and invalid pins; install copies declarative metadata and registers only trusted local catalog artifacts. Newer Blend/Soroswap/Aquarius/DeFindex/OpenZeppelin/Stellar Asset Contracts packages are synthetic local fixtures (not upstream bytecode) with public testnet flows disabled; Reflector live capture is read-only and Trustless Work remains a local fixture with its public gate disabled. |
| CI | Least-privilege `contents: read`; untrusted PR jobs run `npm ci`, checks, build, offline tests, CLI smoke and public browser tests only; worker/compatibility/testnet/release jobs are gated to main/push or manual dispatch, and release signing uses a protected environment and never publishes. Sanitized failure artifacts only. Existing action pins are preserved. The hosted workflow run is unverified from this checkout. |

### Remaining security limits · December 27 update

- The patched Protocol 30 worker supports signed flows for the pinned multisig
  (07d) and wallet (07e) fixtures. Both passed the signed transfer and nested
  `__check_auth` cases and rejected invalid credentials. Run
  `node ops/fixtures-compatibility.mjs --id 07d,07e --concurrency 2` on the
  prepared worker to repeat the check. The December 27 run recorded 76 passes,
  3 expected rejections and no blocked checks. These results apply to the
  tested policies. Default trusted-local replay does not enforce public network admission.
- The 01c Fibonacci host budget remains blocked on the normal budget; default
  limits were not raised to force a pass.
- TTL expiry, extension and archival restoration are metadata-only on the pinned
  host. No connected archival provider is qualified; only the local archive
  adapter is exercised offline. Standalone Quickstart remains unqualified with
  no approved pinned image digest.
- Public Trustless Work testnet lifecycle remains disabled and requires fresh
  explicit approval per signing/submission with dedicated identities and
  credentials. The separate [vault regression](../README.md#on-chain-testnet-proof)
  uses one deliberately failed public testnet invocation and private replays.
- The unsigned beta is public. The Windows launcher and desktop package jobs
  passed in [CI](https://github.com/r0bops/SoroBox/actions/runs/52180102127).
  Native Windows 11/WSL2 acceptance, production signing and newcomer timing
  remain open.
- No secrets, tokens, seed phrases or reusable signed payloads are stored in
  projects, exports, logs, support reports or fixture files.
