# Stage 2.1 validation report — WASM upload and interface discovery

> Historical document. See the [Stage 2.1–2.5 validation report](stage-2-validation.md) for the current behavior, implementation commits and reproduction steps.

**Milestone:** Stage 2.1 only (Builder Slice 2.1). **Disposition: PASS.**
**Implementation commit:** `746b7d80a1a6f41bcf9724a59a45a1250f3dab86` (`feat(playground): implement Stage 2.1 WASM upload and interface discovery`). This report is committed separately after that implementation commit.

## Delivered

- Explicit opt-in playground server: `npm run dev:playground` binds `127.0.0.1:5191` and serves the existing web app plus loopback-only `/api/playground` routes.
- Upload form supports **Choose file**, drag-and-drop, explicit confirmation, and explains that bytes are stored on this machine in `artifacts/playground/` outside the browser and web root.
- Server-side inspection uses the pinned Stellar CLI `26.1.0` in a bounded child process on a generated temporary file. No uploaded module is instantiated in the browser or server.
- Persistence uses `node:sqlite` with versioned migrations (`schema_migrations` version `1`) plus content-addressed bytes under `wasm/<sha256>.wasm`. Identical bytes deduplicate to one record.
- Normalized contract interface records: callable functions, ordered typed arguments, return types, documentation text, constructor, referenced type definitions and signatures.
- Rejections cover Protocol 28, malformed WASM, missing metadata, missing interface spec, malformed/conflicting/unreasonable spec, unsupported constructor/argument signatures and files over 1 MiB. Rejected uploads leave no record or temporary file.
- UI artifact detail includes metadata, compatibility, deployment readiness, separate constructor, searchable function list with expandable argument/return details, referenced types and signature list. No non-working deploy/call actions are shown.
- Legacy browser metadata records keep their inspection view and offer **Reattach WASM**. Reattach verifies SHA-256 in the browser, rejects mismatch without changing the record, and on matching bytes prompts for explicit save and removes the old browser record after success.
- Ordinary `npm run dev` and `npm run preview` report `enabled: false`, reject playground mutations, and preserve legacy browser metadata inspection and Stage 1.

## Fixtures and artifacts

`bash ops/setup-fixture.sh` builds the locked Rust workspace and copies generated artifacts (ignored by Git):

| Fixture | Source | SHA-256 | Discovery result |
| --- | --- | --- | --- |
| Statebox | `contracts/statebox` | `aa41fcb44d42e440199645c4f593fe60d2874d9e31370dcaef36f44e0c4ec7f2` | Protocol 25; `add(delta: u64) -> u64`, `get() -> u64`, `set(value: u64) -> void`; no constructor |
| Protocol 28 probe | generated from Statebox | `3a9180bc8ea351bdae44cb23a730cd9bb76777d4d1dec3503219e3c957f55495` | Rejected: required Protocol 28, backend Protocol 25, rebuild suggestion |
| `is_above` | `contracts/is_above` | `dd6db049ee13469610c4f7dc97fd6c4f6c08000d74105b3e2139af78de486430` | Protocol 25; `is_above(value: i64, limit: i64) -> bool` |
| `playground_edge` | `contracts/playground_edge` | `cadcc3e1b39004825278e430dbefec46be974b3638dfd03cc91c369ea0d15796` | Protocol 25; unsupported constructor blocks deployment; `ping() -> u32` supported; `echo(data: bytes) -> bytes` has unsupported argument/return types with reasons |

The `is_above` fixture is intentionally independent of Statebox and will be used for real private execution evidence in Stage 2.3.

## Commands and observed results

Environment: Node `24.16.0`, npm `11.13.0`, Rust/Cargo `1.95.0`, Stellar CLI `26.1.0`, Docker `29.8.2`.

| Command | Expected | Observed |
| --- | --- | --- |
| `npm run check` | Both TypeScript projects type-check | PASS |
| `npm run build` | CLI/backend build and Vite production build succeed | PASS; `dist/web` built |
| `npm test` | All Node tests pass | **21/21 pass** (12 new playground tests + 9 existing backend/Stage 1 tests) |
| `npm run test:web` with `CHROMIUM_PATH` | All Playwright flows pass | **11/11 pass** (3 new playground flows + 8 existing Stage 1/empty/theme flows) |
| `SOROBOX_RELAY_TRANSPORT=host npm run checkpoint1` | Stage 1 real-worker regression still passes | **PASS**, 30/30 checks, run `20261217161123-r9gnca`, 2026-12-17T16:11:23Z–16:11:47Z |
| Docker cleanup after `checkpoint1` | No SoroBox containers or networks remain | None listed |

The Playwright run used the locally installed Chromium at `/home/rob/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome` via `CHROMIUM_PATH`, because Playwright 1.66 defaulted to browser revision 1259 which was not installed. No mocked execution or worker result was used.

### New automated coverage

Node tests:

- `src/core/playground-spec.test.ts` (5): Statebox signatures, constructor separation/deployment block, referenced type definitions and unsupported-type reasons, malformed/conflicting/undefined-type/count/depth rejection, bounded untrusted text.
- `src/core/playground-service.test.ts` (5): real Statebox/`is_above`/`playground_edge` inspection, Protocol 28/malformed/missing-env-meta/missing-spec/oversized rejection and temp cleanup, duplicate and same-name-different-bytes persistence across service restart, SQLite migration version, stored-byte tamper detection, rejection leaves no record/bytes/temp files.
- `src/core/playground-view.test.ts` (2): read-only no-service middleware rejects mutations; real API checks origin, custom anti-CSRF header, host, content type, method, missing and >1 MiB content-length, chunked >1 MiB upload without content-length, valid uploads, dedup, list/detail, stable error codes and no temp leftovers.

Playwright UI tests (`tests/playground.spec.ts`, serial):

1. Ordinary preview rejects `POST /api/playground/artifacts` (`PLAYGROUND_UNAVAILABLE`), reports `enabled: false`, and still opens legacy browser metadata with `Reattach WASM`.
2. Real fixtures uploaded through file picker and drag-and-drop: Statebox and `is_above` saved and reopened after page reload; metadata/signatures/constructor/search work; Protocol 28 rejected with both versions and rebuild hint; `playground_edge` shows constructor and unsupported Bytes reason; duplicate Statebox deduplicates and does not add a row.
3. Legacy record mismatch leaves the legacy record untouched; matching file verifies digest, prompts explicit save, removes the old browser record, and displays the verified interface.

## How the owner can reproduce

```sh
cd SoroBox
npm ci
bash ops/setup-fixture.sh
npm run check
npm run build
npm test
CHROMIUM_PATH=/path/to/chromium npm run test:web   # or install Playwright Chromium with npx playwright install chromium
npm run dev:playground
```

Open `http://127.0.0.1:5191/sandbox/contracts`.

1. Choose or drop `artifacts/checkpoint1/sorobox_statebox.wasm`, click **Save artifact**, and inspect the verified interface. Close the dialog, reload the page, and reopen it.
2. Choose or drop `artifacts/playground/is_above.wasm` and verify the independent `is_above(value: i64, limit: i64) -> bool` signature.
3. Try `artifacts/checkpoint1/sorobox_statebox_protocol28.wasm` and confirm Protocol 28 vs Protocol 25 rejection and rebuild suggestion, with no new record.
4. Try `artifacts/playground/playground_edge.wasm` and confirm constructor/deployment block and unsupported `bytes` reason.
5. Seed a legacy browser metadata record if needed and use **Reattach WASM** with a wrong file (mismatch) and the matching file (save/remove).
6. In ordinary `npm run dev` or `npm run preview`, confirm the playground is unavailable for saving while legacy metadata inspection and Stage 1 remain usable.

## Limitations and notes

- **Execution is intentionally not implemented in 2.1.** Deployment, workers, simulate and apply are Stage 2.2–2.4; the UI says so and exposes no deploy/call controls.
- Passing inspection verifies metadata/spec shape but does not prove compatibility with a running worker; no worker is started.
- Local playground storage defaults to `artifacts/playground/` and is ignored by Git. Override with `SOROBOX_PLAYGROUND_DATA`; temporary files use `SOROBOX_PLAYGROUND_TMP` or system temp.
- Stage 1 regression used the documented `SOROBOX_RELAY_TRANSPORT=host` fallback for Docker testnet read timeouts on Linux; the normal Stage 1 default remains unchanged.
- The Playwright browser revision was supplied through `CHROMIUM_PATH` as documented above; no browser installation was added to the repository.
