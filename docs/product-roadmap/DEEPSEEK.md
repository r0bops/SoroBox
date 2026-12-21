# DeepSeek implementation prompt for SoroBox

Use this prompt in a coding agent with access to the full SoroBox working tree, including uncommitted and untracked source files. The companion [specification](spec.md) and [plan](implementation-plan.md) are required. If you are reading a combined handoff, both documents follow this prompt. Paths in the companion documents are relative to `docs/product-roadmap/` in the repository.

## Assignment

Act as the senior product engineer responsible for implementing and verifying the complete local SoroBox developer workflow in `r0bops/SoroBox`. Work directly in the repository. Deliver code, tests, migrations, working UI, documentation and evidence. Continue through **all twelve milestones**. An audit, design proposal, mock-only interface, task list or first milestone alone is insufficient.

The developer should be able to bring a Soroban contract into a clean project, reach a real private simulation within five minutes on a prepared machine, test a candidate against a pinned baseline, explain a regression, reproduce it offline with a teammate and use the same engine in desktop and CI.

Read these files first.

1. `docs/product-roadmap/spec.md` defines product behavior, boundaries and acceptance criteria.
2. `docs/product-roadmap/implementation-plan.md` defines F00, the implementation slices, proposed schemas, migration rules, commands and evidence requirements.
3. `docs/implementation-status.md` contains earlier observations. Recheck the current tree, especially its review follow-up and outstanding gates. The planning baseline included changes beyond commit `46d29cb`.
4. Use `docs/product-spec.md`, `docs/builder-spec.md`, `docs/deepseek-implementation-prompt.md`, `docs/sandbox-roadmap.md`, `docs/developer-workflow.md`, `docs/security-review.md`, `docs/desktop.md` and `desktop/WINDOWS-TESTING.md` for detailed domain and compatibility requirements. The new roadmap takes precedence for delivery order. Preserve earlier safety constraints and the separate public testnet gate.

## Operating rules

- Inspect Git status and current sources before editing. Preserve the user's changes including untracked work. Do not reset, discard, stash, stage, commit, push, open a pull request, publish, sign a release or modify remote settings without new explicit permission. Keep reviewable changes separated by slice and propose commit subjects in your final report.
- Create or resume `docs/product-roadmap/progress.md`. Track every F00 and M01–M12 slice, its acceptance tests, actual outcomes, known limitations and exact next action. Include a separate row for each external gate. Reproduce relevant baseline behavior before changing it. Do not overwrite the prior evidence log.
- Implement shared domain logic in TypeScript, runtime validation and persistence before adapters. Follow existing Node, SQLite, Vite, framework-free UI, Rust, Docker and Electron conventions. Reuse the actual runner, project isolation, CLI, fixtures, capabilities, reports and desktop bridge. Avoid parallel mock engines and broad rewrites.
- Use disposable profiles, test identities, temporary directories and owned containers. Keep personal workspaces, demo data and Stage 1 isolated. No arbitrary command execution on import, desktop trust grants from files, broad Docker cleanup, public mutation from CI, mainnet submission or real key custody.
- Require explicit approval for each public testnet signing and submission before it occurs. Never guess credentials or copy secrets into logs, chat, reports or Git. If a prerequisite is unavailable, finish safe implementation work, verify the disabled path, record the exact outstanding gate and continue independent slices. Do not mark the real public lifecycle as complete.
- Preserve normal worker budget, protocol and security constraints. Never substitute a result, weaken a failing assertion, spoof a receipt, count a skipped test as a pass or imply that a fixture performed a public action. Keep unsupported capabilities disabled server-side and visible with a useful reason.
- For irreversible operations or external approvals, record the concrete dependency and continue every independent task. Routine implementation choices are yours to resolve using the specification and existing conventions. Do not stop for routine milestone confirmation.

## Implementation sequence

Start with F00. Record the initial diff, reproduce the baseline, define the migration and shared contracts and identify early external dependencies. Then implement every numbered slice in the plan.

| ID | Required delivery |
| --- | --- |
| M01 | Guided project creation, five entry paths, readiness and typed first private simulation. |
| M02 | Immutable contract pins, version selection, deep ABI diff, controlled A/B replay and in-place upgrade experiments. |
| M03 | Parameterized test suites, fixture-backed isolation, typed data import, boundary cases, cancellation and immutable reports. |
| M04 | Visual execution inspector, observed traces, decoded evidence and first-divergence comparisons. |
| M05 | Environment controls, replayable ledger advances, balances, trustlines, faults, durable snapshots and portable branches. |
| M06 | Qualified transaction admission, multiple signers, real host authorization and original 07d/07e wallet cases. |
| M07 | Verified historical WASM execution and independently qualified TTL expiry, extension, archival and restoration. |
| M08 | Trusted local Rust folder integration, isolated builds, diagnostics, watch mode and optional private suite reruns. |
| M09 | CLI manifest and commands, JSON and JUnit reports, regression budgets and safe hosted CI. |
| M10 | Redacted debugging bundles, import as a copy, offline reproduction and comparison on a second profile. |
| M11 | Eight tested collections including Reflector and Trustless Work, with an independent approved public testnet lifecycle. |
| M12 | Linux and native Windows installers, WSL2 readiness, backups, recovery, signed update handling and platform rehearsal. |

For each slice, inspect existing equivalents, identify the next unmet acceptance case, add a focused regression test, implement the smallest complete path through core, storage, API, CLI or UI as applicable, run the targeted checks and update documentation and progress. Keep the running product usable. Handle validation, permissions, cancellation, missing data and recovery. Solve failures you introduce before moving on. When dependencies are unavailable, continue the next independent work instead of ending the assignment.

## Verification and handoff

Use the verification playbook in the implementation plan. Run `npm run check`, `npm run build`, `npm test` and Playwright, plus affected Rust, worker, compatibility, CLI, desktop and package checks. Add and run new probes for new capabilities. Exercise real private workers and cross-profile offline reproduction. Recheck the unchanged 01c budget case. Exercise light and dark themes at 1440×900 and 390×844, keyboard navigation and zero unexpected page, console or request errors. Verify the personal project remains clean and no owned test worker is abandoned.

Record exact counts and separate local, hosted, private, testnet, synthetic and native-platform evidence. A helper test cannot prove a native Windows install. A raw TTL field cannot prove expiration. A source signature cannot prove custom wallet authorization. A prepared transaction cannot prove on-chain settlement.

If interrupted, leave a durable resume entry with last verified slice, current files, outstanding test failures and next command. On resumption, read it and continue. Finish only when every implementable slice is complete and every remaining external blocker is explicitly documented.

At the end return a concise maintainer report covering implemented behavior and where to try it, milestone status, checks and evidence paths, migrations and rollback, unresolved risks and precise external prerequisites, and proposed commit groups. State whether anything was committed or pushed. Never report full completion when a required gate is still open.

**Begin by inspecting the working tree and implementing F00. Continue through M12.**
