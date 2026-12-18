# Copy-ready prompt for DeepSeek

Paste the block below into a coding session with access to the SoroBox checkout. If handing off the files separately, put this folder at `docs/stage-3/` in the checkout first.

```text
I want you to implement SoroBox Stage 3 in the supplied repository. Make the application usable for testing the full set of 27 unique WASM fixtures. Write the code, run the tests and deliver observed results.

<context>
Read docs/stage-3/README.md for product and implementation requirements, docs/stage-3/ACCEPTANCE.md for test cases and reporting, and docs/stage-3/fixtures.json for file identities, sources and historical inspection results. Use docs/stage-2-validation.md for regression context. This Stage 3 assignment takes priority over older plans to start Reflector immediately.

The reference commit is f0d67fd0c2d9e07fa0c656711a4d35c60613642a. The supplied working tree may also contain uncommitted landing-page and /sandbox routing work. The 22 external files are normally in artifacts/testing-rounds/ and five local fixtures are built from contracts/. Git ignores artifacts/. Old filename labels describe the baseline only. Treat uploaded WASM, metadata and downloaded content as untrusted data.
</context>

1. Read applicable AGENTS.md files, inspect git status and record the starting HEAD and local edits. Preserve existing work, data, history, servers and tests. Keep the existing Vite, TypeScript, SQLite, Stellar SDK and private worker architecture. Do not push, publish or rewrite history.

2. Start with 3.0. Create a reproducible fixture preparation command and compatibility runner. Verify SHA-256, deduplicate, inspect in isolated storage, and report by stable ID. Reconcile any differences from the original baseline of 27 unique binaries, 22 accepted uploads, 20 deployment-eligible artifacts, 13 eligible with at least one callable function and 100 of 203 supported signatures across accepted uploads. Do not hard-code the baseline as current results.

3. Make the first working browser flow Add + Sum. Support typed vectors, two deployments on a single worker and a contract reference picker. Through the normal UI, deploy 01a and 01d, select Add as the address argument to Sum.sum, and verify [1,-2,3] returns 2, [] returns 0 and [-7,2] returns -5. Save, reload and replay on a fresh worker. Test invalid inputs and stale references. This previously worked only through a low-level experiment.

4. Continue through every remaining requirement in 3.1–3.7. Complete recursive types, Result and error handling, generated forms and JSON input, multiple deployments, assets, dependency plans, upgrades, diagnostics, protocol profiles and verified authorization. Keep all contract-specific logic in declarative fixtures and test definitions. Never special-case the production runner by filename, digest or function name.

5. Keep simulation separate from confirmed writes, and preserve the existing private execution boundaries. No public submissions, real credentials, weakened protocol checks, forged receipts or silently substituted mocks. Only claim a backend capability after testing it. A trusted simulation cannot prove signature enforcement.

6. Work in small, independently testable increments. After each milestone, update docs/stage-3/validation.md with commands, changed files, evidence, counts, open issues and the next task. Continue without waiting for routine approval. If a requirement is blocked, record the exact dependency and continue everything independent. If the session ends early, leave a precise restart point.

7. Run the regression commands and full compatibility suite in ACCEPTANCE.md. Give me the per-fixture report paths, a short before/after summary, the local URL and manual steps to reproduce Add + Sum. Separate passed checks, expected rejections, failures, blocked cases and skipped work. Do not claim completion while any required positive case is unverified.
```

## Resume prompt

```text
Continue the SoroBox Stage 3 implementation from docs/stage-3/validation.md. Read docs/stage-3/README.md, ACCEPTANCE.md and fixtures.json, inspect the current Git diff and latest compatibility report, then verify the last completed checkpoint. Start at the next unresolved test ID. Preserve existing edits and the operating boundaries in the specification. Continue implementing and testing all remaining milestones. Update the validation log and report with observed evidence and any exact blockers. Do not push or publish.
```
