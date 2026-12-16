# SoroBox — UX/UI mockup specification for Kite

**Document purpose.** Hand this document to Kite to produce a complete desktop web-app UI mockup for SoroBox. It describes the entire product, prioritizes the P0 hackathon workflow, and gives screen-by-screen requirements, sample content, visual direction, states and exact labels.

**Primary design target.** Desktop web app, `1440 × 1024` primary frame, usable down to `1024px` wide. This is a developer tool, not a mobile app. A light theme with a dark navy navigation rail is the default. Dark mode may be shown as an optional variation, but the main mockup set should use the light theme.

**Product in one line.** SoroBox is a free, open-source testing workspace for Stellar and Soroban that lets developers import contracts, configure actors and environments, run reusable multi-transaction scenarios, inspect real execution evidence, and rerun with changed inputs.

**Brand line.** `SoroBox — Discover. Integrate. Simulate.`

---

## 0. Copy-paste brief for Kite

Use this section as the short generation brief. The rest of the document supplies detail and sample content.

> Design a complete, polished desktop web-app mockup for **SoroBox**, a self-hosted testing workspace for Stellar/Soroban smart contracts. The product feels like a serious developer tool: precise, calm, evidence-first and trustworthy. Combine the clarity of a modern API workspace with the density of an execution inspector. Avoid generic crypto/Web3 aesthetics, neon gradients, floating 3D coins, fake dashboards full of charts, or playful consumer-app styling.
>
> Use a **light UI** with a **deep navy left sidebar**, white cards, fine cool-gray borders, crisp typography, and monospace type for addresses, hashes, XDR, typed values and receipts. Primary accent is indigo; **private sandbox** is teal; **public Stellar testnet** is violet; pass is green, failure is red, warning/caution is amber. Use text labels plus icons and color, never color alone.
>
> Build the navigation around: **Overview, Contracts, Environments, Actors & variables, Integrations, Scenarios, Runs, Settings**. A persistent top bar shows the workspace breadcrumb, the currently selected environment, and a compact environment/authorization badge. The key design principle is: **a user must always know where they are, which environment they are acting on, whether a write is a simulation, a private apply, or a signed public-testnet submission, and what evidence supports the result.**
>
> The main P0 product surfaces are: workspace overview; contract library and contract detail with ABI/functions and deployments; upload-WASM modal with protocol compatibility result; environments list and private-worker detail showing backend, protocol, trusted authorization, isolation/relay status, limits and reset; actors and typed variables; integration library for Reflector and Trustless Work with install/prerequisite flows; ordered scenario editor with typed inputs, output references, assertions and expected failures; run inspector with separate execution/assertion status, state reads, local private receipts or public testnet hashes, failure phase/code, skipped steps, resource estimates and teardown; and run history/compare.
>
> Show realistic populated states and important edge states: a compatible Protocol 25 WASM upload; an incompatible Protocol 28 rejection with a clear remediation message; a private environment labeled **Trusted**; a Reflector price-condition scenario with baseline/shock/stale steps; a failed private call that is an **expected rejection**; a public-testnet Trustless Work escrow run with real-looking public receipt treatment; a capability-disabled action; and a pending/ambiguous submission warning.
>
> Never show secrets, seed phrases, private keys or unredacted credentials. Never present private Fork receipts as public Stellar transaction hashes. Never show missing/unsupported fields as zero. Clearly label mockup data as sample data where it is not from a recorded run. The mockup should make the distinction between **Simulate**, **Apply**, and **Submit to testnet** obvious everywhere.

---

## 1. Product definition

### 1.1 What SoroBox is

SoroBox is a workspace for testing Stellar/Soroban applications against real contract execution and reusable scenarios. A developer can:

1. **Discover** a curated integration or bring a compiled contract.
2. **Configure** contracts, actors, typed variables and environments.
3. **Compose** ordered multi-step scenarios with assertions and expected failures.
4. **Execute** privately in an isolated sandbox or publicly on Stellar testnet.
5. **Inspect** return values, state reads, receipts, errors and supported resource fields.
6. **Rerun** from a clean environment with changed inputs and compare the evidence.

The workspace is the product unit. A scenario/collection is the core testing artifact. A private environment is an ephemeral runtime with its own state. A public-testnet run is a real signed network run.

### 1.2 What SoroBox is not

- Not a full web IDE, Rust editor or compiler.
- Not another Stellar transaction builder or one-off lab form.
- Not a new blockchain VM.
- Not a production custodian, wallet, escrow service, exchange or financial adviser.
- Not a generic analytics dashboard.
- Not a claim of production-grade isolation or security certification in the first release.
- Not a place for mainnet writes, real funds, seed phrases or plaintext private keys.

### 1.3 Users and jobs

| User | Job to be done | What the UI must make easy |
| --- | --- | --- |
| Soroban application developer | Bring compiled WASM, recreate state, test contract interactions and find which call changed an outcome | Upload/deploy quickly, compose sequential steps, inspect state and rerun from a fresh fixture |
| Protocol team / integration engineer | Provide reusable integration collections with roles, inputs, dependencies and expected outcomes | Install a versioned integration, configure roles and assets, run a template, inspect evidence |
| Hackathon team / educator | Get an executable starting point and a clean reset | Use templates, understand the mode/environment, reset safely |
| Later: CI / agent / API user | Run the same saved scenario programmatically | Stable scenario definitions, immutable runs, clear statuses and evidence |

### 1.4 Product principles for the UI

1. **Evidence over decoration.** Show real execution evidence first. Do not invent fields the backend does not expose.
2. **Mode is never ambiguous.** Simulate, Apply and Submit to testnet must look and read differently on every action and result.
3. **Environment is always visible.** Private sandbox and public testnet have distinct badges, colors and labels.
4. **Trusted is labeled trusted.** Private Fork execution is explicitly marked `Trusted` and must not look like verified signing.
5. **One ordered step list.** Scenario editing uses a linear ordered list, not a node graph.
6. **Execution status and assertion status are separate.** A successful call returning `false` is not an execution failure. An expected rejection can pass its assertion while its execution status remains failed.
7. **Failures are diagnosable.** Show the failing phase, a stable error key/code where available, which earlier writes remain committed, and which later steps were skipped.
8. **Unsupported means visibly unsupported.** Disabled actions must explain why and what backend/capability is missing.
9. **No secret leakage.** Public identifiers and labels only; credentials and signer material live server-side or in a wallet.
10. **Density with calm.** The UI is information-rich but uses grouping, whitespace, hierarchy and consistent monospace treatment to stay readable.

### 1.5 Release scope and mockup priority

| Scope | Features | Mockup treatment |
| --- | --- | --- |
| **P0 private sandbox** | Contract upload/deploy, environments, actors/variables, integrations, scenario editor, private run, run inspector, local receipts, expected failures | Primary, fully designed frames |
| **P0 complete hackathon product** | Reflector collection on private sandbox, Trustless Work collection on public testnet, account/asset helpers, installable packages | Primary, fully designed frames |
| **P1** | Portable scenario export/import, run comparison, multiple workspaces, richer presets, additional integrations | Show as secondary/navigation-ready frames where useful |
| **Future** | Verified local signing, connected forks/captured replay, checkpoints/branches, historical replay, advanced diagnostics, automation/CI, publishing, hosted teams | Show in roadmap/IA notes or clearly labeled future frames; do not let them crowd the P0 flow |

---

## 2. Core concepts and vocabulary

Use these exact terms consistently in labels, headings and empty states.

| Concept | UI term | Meaning | Example |
| --- | --- | --- | --- |
| Workspace | **Workspace** | Saved project containing artifacts, actors, variables, integrations, scenarios and run history | `Protocol Lab` |
| Compiled contract | **Artifact** | Uploaded WASM stored by SHA-256 with extracted metadata/spec | `consumer.wasm` |
| Deployed contract | **Deployment** | Address bound to an environment/network plus observed WASM hash and runtime | `consumer` on `Private sandbox A` |
| Environment configuration | **Environment** | Saved configuration for private sandbox or public testnet | `Private sandbox A` |
| Ephemeral worker | **Runtime** / **Worker** | Actual running private instance with ID, state, expiry and cleanup | `worker-…`, ledger `6233960` |
| Test identity | **Actor** | Sandbox or public-testnet identity/role with public identifier and signer reference | `sandboxOperator`, `provider` |
| Typed input | **Variable** / **Value** | Typed reusable or step-local value | `thresholdBps = u32 9000` |
| Integration package | **Integration** | Versioned protocol package with operations, templates and prerequisites | `Reflector 0.1.0` |
| Ordered test | **Scenario** | Versioned ordered list of steps and assertions | `Reflector price conditions` |
| One scenario execution | **Run** | Immutable record of inputs, environment, results, evidence and teardown | `Run #24` |
| One scenario item | **Step** | Operation, actor, inputs, mode, expected outcome and assertions | `baseline`, `shock`, `stale` |
| Local execution receipt | **Private receipt** | Fork worker receipt reference; not a public transaction hash | `6d3c7e…cf2df` |
| Public transaction | **Public testnet tx** | Confirmed testnet transaction hash with explorer link only when final | `a3f9…c21e` |
| Captured data | **Observation** | Read-only external data with provenance | Captured BTC/USD quote |
| Synthetic fixture input | **Synthetic input** | Locally applied or fixture-only value | Fixture timestamp, shocked price |

### 2.1 Mode vocabulary

| Mode | Label | Meaning | Visual treatment |
| --- | --- | --- | --- |
| Read | **Read** | Query state or call a read-only function; no writes | Slate/blue outline chip, eye/book icon |
| Simulate | **Simulate** | Preview execution without committing ledger writes | Blue outline chip, play-preview icon |
| Apply | **Apply** | Commit a write to the selected private worker | Teal filled chip, commit/check icon |
| Submit to testnet | **Submit to testnet** | Sign and send a real transaction to public Stellar testnet | Violet filled chip, send icon |
| Fund | **Fund** | Controlled native XLM setup on a managed sandbox actor or testnet funding helper | Slate/teal chip, wallet/plus icon |
| Assert | **Assert** | Check a typed output/state value | Neutral chip, check-square icon |

### 2.2 Environment and authority badges

Use badge + icon + text, never color alone.

- `Private sandbox` — teal chip, cube/box icon. Always paired with the selected runtime/worker where relevant.
- `Public testnet` — violet chip, globe/network icon. Always paired with `Signed` or `Signer required`.
- `Trusted` — amber outline chip, open-lock icon. Tooltip/callout: *“Fork accepts unsigned local envelopes. Use for private execution, not authorization certification.”*
- `Read-only` — slate chip, eye icon, used for captured observations and absence checks.
- `Simulate` / `Apply` / `Submit to testnet` — mode chips described above.
- `Compatible` — green check chip; `Incompatible` — red/amber warning chip with required vs backend protocol.

---

## 3. Experience model

### 3.1 Primary workflow

The left-to-right mental model across the app is:

```text
Workspace → Contracts / Integrations → Environment + Actors/Variables → Scenario → Run → Inspect → Rerun
```

The user should be able to move through this loop without losing context:

- From a contract, jump to a deployment or create an invocation.
- From an integration, install a package and open its scenario template.
- From a scenario, choose an environment and run.
- From a run, click a step to see its inputs, output, receipt and state evidence.
- From a run, rerun from a fresh private environment or open a comparison.

### 3.2 Destination and mode rules

- A scenario’s **write steps stay in one environment**. The run header always shows the environment and mode.
- Private writes route only to the selected private worker. A private failure ends on the private path and never falls back to public submission.
- Public testnet writes require a signed, explicit `Submit to testnet` action. Never visually auto-promote a private failure to a testnet run.
- A read-only external quote may be captured before or during setup and bound as input data.
- Interactive pages use the top-bar environment selector for actions like deploy, simulate, apply or fund. Scenario runs show the frozen run environment in the run header.
- Destructive actions are explicit: `Reset environment` and `Stop runtime` are different actions; `Reset` creates a new runtime and discards private state.

### 3.3 Evidence and labeling rules

Every result surface must preserve these distinctions:

| Evidence type | UI label | Rendering |
| --- | --- | --- |
| Private Fork apply receipt | **Private receipt** | Teal/slate chip, monospace hash, copy button, tooltip *“Local worker reference — not a public Stellar transaction hash”* |
| Public confirmed transaction | **Public testnet tx** | Violet chip, monospace hash, copy button, explorer link only when `status = final/confirmed` |
| Captured external observation | **Captured observation** | Blue/cyan tag; shows network, contract, hash, ledger, timestamp and capture time |
| Synthetic local input | **Synthetic input** | Amber tag; shows that this is a fixture value |
| Resource estimate | **Estimate** | Neutral tag; never label as exact network fee |
| Missing field | **Unavailable** | Dashed/disabled field or italic muted text; never show `0` or a blank card without explanation |
| Simulate result | **Simulation only** | Blue tag; explicitly says no state committed / no receipt |
| Expected failure | **Expected failure** | Execution status shows `FAILED`, assertion status shows `PASSED`; text states the matched phase and code |
| Unsupported capability | **Unsupported on this backend** | Amber/neutral warning with remediation and disabled action |

---

## 4. Information architecture and navigation

### 4.1 App shell

**Left sidebar** — fixed `232px` wide, dark navy `#0B1220`, full height.

Top of sidebar:
- SoroBox wordmark and small geometric box/ledger mark.
- Workspace switcher card: `Protocol Lab` with a small workspace avatar and a chevron. P0 has one workspace; the switcher is present but minimal.

Primary navigation, with line icons and labels:
1. **Overview**
2. **Contracts**
3. **Environments**
4. **Actors & variables**
5. **Integrations**
6. **Scenarios**
7. **Runs**
8. **Settings** (pinned near bottom)
9. Help / keyboard shortcuts area and user/avatar at the very bottom.

Use small count badges only where meaningful: e.g., number of scenarios or active runs. Avoid noisy badges everywhere.

**Top bar** — `64px` high, white/surface, bottom border.

Left side:
- Breadcrumb: `Workspace / Reflector price conditions` or `Contracts / consumer`.
- On mobile/narrow widths, breadcrumb truncates with ellipsis.

Right side:
- Environment selector pill (important): shows current interactive environment with a small colored dot/icon, environment name, protocol and authority label. Example:
  - `Private sandbox A · Protocol 25 · Trusted`
  - `Public testnet · Protocol 30 · Signer required`
- Global search / command palette trigger (`⌘K`) with placeholder `Search contracts, scenarios, runs…`.
- Help icon and small avatar circle.

**Global status strip** — optional, only on environment/run pages:
- Private pages show a slim teal-tinted callout or inline banner: `Private sandbox · Trusted execution — unsigned local envelopes accepted. Not verified signing.`
- Public pages show a slim violet-tinted callout: `Public Stellar testnet · Real transactions require signing and confirmation.`

### 4.2 Route map

| Route | P0 priority | Page |
| --- | --- | --- |
| `/` | P0 | Overview |
| `/contracts` | P0 | Contracts library |
| `/contracts/:id` | P0 | Contract detail |
| `/environments` | P0 | Environments list |
| `/environments/:id` | P0 | Environment detail / runtime |
| `/actors` | P0 | Actors & variables |
| `/integrations` | P0 | Integrations library |
| `/integrations/:id` | P0 | Integration detail / install |
| `/scenarios` | P0 | Scenarios list |
| `/scenarios/:id` | P0 | Scenario editor |
| `/runs` | P0 | Run history |
| `/runs/:id` | P0 | Run inspector |
| `/runs/compare?left=:id&right=:id` | P1 | Run comparison |
| `/settings` | P0 minimal | Settings / connections |
| Future routes | Future | Checkpoints, historical replay, automation, publishing, team admin |

### 4.3 Empty workspace / onboarding

The first-run empty state should guide the user through one real path:

1. Upload a compiled contract or install Reflector.
2. Start a private environment or select public testnet.
3. Open a scenario template or create a scenario.
4. Run and inspect.

Show a compact three-step checklist card with clear CTAs: `Upload WASM`, `Install Reflector`, `Open sample scenario`. Do not show a giant marketing hero inside the app.

---

## 5. Visual direction and design system

### 5.1 Personality

- **Trustworthy developer infrastructure** — calm, precise, legible, technical.
- **Evidence-first** — receipts, hashes, state reads and timestamps are first-class visual elements.
- **Modern API workspace** — not a spreadsheet, not a generic admin template, not a crypto casino.
- **Quiet confidence** — restrained color, crisp borders, purposeful monospace, short labels, no excessive gradients or glowing effects.

### 5.2 Layout and density

- Reference frame: `1440 × 1024`.
- Sidebar: `232px`; top bar: `64px`; main content padding: `32px`; page max-width: `1280px`.
- Scenario editor and run inspector use a split pane: ordered step list (~`320px`) + detail/config pane (~`560–720px`) + optional inspector summary rail.
- Cards: white surface, `1px` border `#E2E8F0`, radius `12px`, very subtle shadow or none.
- Inputs/buttons: `36–40px` height; radius `8px`.
- Table rows: `44–52px` height; headers `12px` uppercase/medium with letter spacing or `13px` semibold muted.
- Use `8px` spacing grid; page sections separated by `24–32px`; card padding `20–24px`.
- Avoid nested cards more than two levels deep. Use section headers and dividers instead.

### 5.3 Color tokens

Use these as design guidance, not necessarily exact pixel values.

| Token | Hex | Use |
| --- | --- | --- |
| `navy-950` | `#0B1220` | Sidebar, dark code/evidence panels |
| `navy-900` | `#0F172A` | Primary headings, dark surfaces |
| `slate-700` | `#334155` | Body strong text |
| `slate-500` | `#64748B` | Secondary text, metadata |
| `slate-300` | `#CBD5E1` | Disabled/borders |
| `slate-200` | `#E2E8F0` | Default borders |
| `slate-100` | `#F1F5F9` | Subtle fills |
| `slate-50` | `#F8FAFC` | App background |
| `white` | `#FFFFFF` | Cards, surfaces |
| `indigo-600` | `#4F46E5` | Primary buttons, active nav, links |
| `indigo-50` | `#EEF2FF` | Selected backgrounds |
| `teal-600` | `#0D9488` | Private sandbox accent, Apply mode |
| `teal-50` | `#F0FDFA` | Private tint |
| `violet-600` | `#7C3AED` | Public testnet accent, Submit mode |
| `violet-50` | `#F5F3FF` | Public testnet tint |
| `green-600` | `#16A34A` | Passed / success |
| `green-50` | `#F0FDF4` | Success tint |
| `red-600` | `#DC2626` | Failed / error |
| `red-50` | `#FEF2F2` | Error tint |
| `amber-600` | `#D97706` | Warning / trusted / attention |
| `amber-50` | `#FFFBEB` | Warning tint |
| `blue-600` | `#2563EB` | Info / simulate / observation |

For code/evidence panes, use a dark navy surface `#0B1220` with light text `#E2E8F0` and muted `#94A3B8`; this creates a clear visual separation from normal UI text.

### 5.4 Typography

- **UI sans:** Inter or Geist. Use `14px` body, `13px` dense controls/metadata, `12px` labels, `16–20px` card titles, `24–28px` page titles.
- **Monospace:** JetBrains Mono or Geist Mono for addresses, hashes, XDR, typed numeric values, receipts and code snippets. Use `12–13px` in tables/code blocks.
- **Numbers:** Always use tabular numerals for ledgers, prices, amounts and counts.
- Avoid all-uppercase headings except tiny labels/badges; use sentence case for page titles and card headings.

### 5.5 Icons and motion

- Use simple 1.5–2px line icons, ideally Lucide-style: box, file-code, layers, play, eye, check, x, alert-triangle, shield, lock-open, send, sparkles? Avoid sparkles for serious actions. Use `chevron`, `copy`, `external-link`, `refresh`, `wallet`, `flask`, `database`, `clock`, `globe`, `terminal`.
- Motion is minimal: subtle hover states, 120–160ms transitions, small spinner for running steps, progress fill for provisioning. No animated backgrounds.
- Use a dot-grid or faint ledger-line motif only as a subtle empty-state/header accent; do not decorate data tables.

### 5.6 Accessibility and clarity

- WCAG AA contrast for text; never rely on color alone for pass/fail or environment identity.
- Every badge includes text. Every icon-only button has a tooltip and accessible label.
- Keyboard focus rings visible; modals/drawers trap focus and close with `Esc`.
- Status text should be readable without color: `PASS`, `FAIL`, `Pending`, `Skipped`, `Unsupported`.
- Tables have clear column headers, sticky header where appropriate, and truncation with copy affordance for hashes/IDs.
- Avoid small `10px` text for important labels; minimum `12px` for metadata.

---

## 6. Shared components and state patterns

These components appear throughout the mockup and should be designed once, consistently.

### 6.1 Top-bar environment selector

A pill/button with:
- Environment type icon and color (teal private, violet public).
- Environment name.
- Protocol pill.
- Authority label: `Trusted` (amber outline) or `Signer required` (violet/outline).
- Chevron; opens a dropdown listing environments with status dots (`Running`, `Stopped`, `Expired`, `Configured`, `Blocked`).

### 6.2 Mode chips

- `Read` — slate/blue outline.
- `Simulate` — blue outline; tooltip: *“Preview without committing ledger writes.”*
- `Apply` — teal filled; tooltip: *“Commit this write to the selected private worker.”*
- `Submit to testnet` — violet filled; tooltip: *“Sign and submit a real transaction to Stellar testnet.”*

In scenario steps and run results, the mode chip sits next to the operation name, never hidden in a menu.

### 6.3 Trusted banner

A compact amber-tinted callout on private environment and private run surfaces:

> **Trusted execution.** This private backend accepts unsigned local envelopes. Use it to test contract behavior and state, not to certify signatures or Soroban authorization.

Include a small open-lock icon. Do not make it look like an error; it is a capability disclosure.

### 6.4 Protocol compatibility callout

Two versions:

**Compatible:**
- Green check icon, `Compatible with Private sandbox A`.
- Required protocol `25` · Backend protocol `25`.

**Incompatible:**
- Red/amber warning panel.
- Title: `This artifact requires Protocol 28, but the selected backend supports Protocol 25.`
- Body: `Upload was rejected before execution. Rebuild with soroban-sdk 25.3.2 for this backend, or select a separately qualified newer backend.`
- Actions: `Choose another environment`, `Copy hash`, `Save artifact for later` if allowed.

### 6.5 Capability-disabled action

Disabled button with a tooltip or inline helper:

> **Unsupported on this backend.** Raw storage editing is not exposed by the selected private backend. Use a typed contract call or select a qualified backend.

Never simply grey out a button with no explanation.

### 6.6 Status pills

Use text + icon + color:

- `PASS` / `Success` — green check.
- `FAIL` / `Failed` — red x.
- `Pending` — amber/blue clock/spinner.
- `Running` — blue spinner.
- `Skipped` — neutral dash/slash.
- `Unsupported` — amber outline.
- `Blocked` — amber/red warning with reason.
- `Expired` — neutral/amber clock.
- `Not run` — neutral outline.
- `Simulation only` — blue eye/play chip.
- `No state change` — neutral.

### 6.7 Evidence value / hash chip

- Monospace, truncated middle for long values: `6d3c7e12…81cf2df`.
- Copy icon on hover/always visible.
- Type prefix for typed values: `u64`, `i128`, `bool`, `address`, `symbol`, `string`, `option<...>`.
- External-link icon only on confirmed public testnet hashes and public contract addresses. Private receipts and local contract IDs never get an explorer link.
- Tooltip on private receipt: *“Private Fork worker receipt reference. Not a public Stellar transaction hash.”*

### 6.8 Step card / timeline item

Each item in a scenario or run timeline shows:
- Drag handle in editor, step number in run.
- Operation icon and operation label.
- Step ID in monospace or semibold.
- Mode chip.
- Actor avatar/initials or short actor label.
- Execution status and assertion status as separate small pills.
- Summary line: `set(42) → ok`, `get() → 0`, `consumer.eligible() → false`, etc.
- Optional duration or ledger/time stamp.
- Click selects the step and opens detail panel; selected state has indigo left border and/or `indigo-50` background.

### 6.9 Step detail panel

Sections, in order:
1. Header: step ID, operation, mode chip, execution status pill, assertion status pill.
2. Inputs: frozen resolved values; references show source chips like `From variables.thresholdBps` or `From steps.deployOracle.contractId`.
3. Result: typed return value or explicit `void` / `No return value`.
4. Evidence: private receipt or public tx, ledger/time, diagnostics, resource estimates.
5. State reads: table of before/after values with `Read` mode and contract/function.
6. Assertions: each assertion `PASSED`/`FAILED`/`NOT RUN` with expected vs observed.
7. Error block, if any: phase badge (`simulation`, `apply`, `signing`, `submission`, `confirmation`, `timeout`), error key/code, readable detail, collapsible raw detail.

### 6.10 State read card

A compact table or stacked row pair:

| Read | Before | After |
| --- | --- | --- |
| `statebox.get()` | `u64 0` | `u64 42` |

For simulate, show `After = unchanged` or `No state committed`. For reads that only exist after, show `Not available before` rather than `0`.

### 6.11 Assertion row

- `PASSED` green check: `returnValue eq bool true` · Expected `bool true` · Observed `bool false` if failed.
- Failed state uses a soft red background with explanation.
- Expected failure match: `Execution FAILED` (red) + `Assertion PASSED` (green) + line `Matched expected failure in phase simulation with code ContractError(4)`.

### 6.12 Empty, loading and error states

- **Empty:** simple line illustration/icon, one-sentence explanation, one primary action, one secondary link. No huge blank cards.
- **Loading:** skeleton rows/cards with subtle shimmer; for provisioning, show a step-by-step checklist with active spinner.
- **Error:** inline callout at the top of the relevant section plus a retry/remediation action; preserve any partial progress.
- **Blocked:** show exact prerequisite (e.g., `Trustless Work API key not configured` or `USDC trustline missing`) and a link/action to configure it.
- **Expired runtime:** banner `This private runtime expired at 12:45 UTC. Reset to start a fresh environment; run history is unchanged.`

---

## 7. Screen-by-screen specification

### 7.1 Overview / Workspace home

**Purpose:** Orient the developer, show the current workspace state, and provide the fastest path into the next action.

**Layout:**
- Page header: `Protocol Lab` workspace title, short description, `Upload WASM` primary button, `New scenario` secondary.
- Top row of four compact operational cards (not decorative charts):
  1. **Private sandbox** — `Private sandbox A` · `Running` · `Protocol 25` · `Trusted` · Worker `a-…` · `Reset` menu.
  2. **Public testnet** — `Stellar testnet` · `Protocol 30` · `Signer required` · `Configured`.
  3. **Integrations** — `Reflector` installed, `Trustless Work` installed / `Needs setup`.
  4. **Scenarios** — `3 saved`, `1 template`, last run time.
- Below: two-column area:
  - Left (wider): **Recent runs** table with scenario name, environment/mode badge, disposition (`PASS`, `FAIL`, `BLOCKED`, `PENDING`), started time, duration. Row click opens Run inspector.
  - Right: **Installed integrations** compact cards with version, supported mode and an `Open` action; **Quick start** checklist for first-time users if workspace is new.
- Optional small note: `Workspace setup is saved. Private runtimes are recreated from fixture steps.`

**Do not:** show arbitrary bar charts, TVL, token balances or marketing stats.

---

### 7.2 Contracts library

**Purpose:** Manage uploaded compiled WASM and public deployed references, and show compatibility at a glance.

**Header:** `Contracts` with subtitle `Compiled WASM and deployed references available to this workspace.` Actions: `Upload WASM` (primary), `Add deployed address` (secondary).

**Filters:** Tabs or segmented control `All`, `Uploaded WASM`, `Public references`; search input; environment compatibility filter (`Compatible with Private sandbox A`).

**Table columns:**
- Name + file/address sublabel.
- Type chip (`WASM artifact`, `Public reference`, `Deployment`).
- SHA-256 short hash with copy.
- Protocol (e.g., `Protocol 25`, `Protocol 28`, `Unknown`).
- Compatibility chip (`Compatible`, `Needs Protocol 28`, `Not checked`).
- Deployments count or environment chips.
- Last updated.
- Row actions: `Open`, `Deploy`, `Call`, `…`.

**Sample rows for mockup:**
- `statebox.wasm` — WASM artifact — `aa41fc…c7f2` — Protocol 25 — `Compatible` — 2 deployments (Private A, Private B).
- `oracle.wasm` — WASM artifact — Protocol 25 — `Compatible`.
- `consumer.wasm` — WASM artifact — Protocol 25 — `Compatible`.
- `Reflector exchanges oracle` — Public reference — `CCYOZJ…R63` — `Read-only` — protocol 30 upstream / observed.
- `Trustless Work Escrow` — Public reference — `C…` — `Public reference` — `Signer required` on testnet.
- Optionally a Protocol 28 artifact row with `Needs Protocol 28` and disabled deploy.

**Empty state:** `No contracts yet. Upload a compiled WASM or import a deployed testnet address.` Buttons `Upload WASM`, `Add deployed address`.

---

### 7.3 Upload WASM modal

**Purpose:** Validate a compiled artifact before allowing it to be deployed/executed.

**Flow:**
1. Initial: modal titled `Upload compiled WASM` with dropzone `Drop a .wasm file here or browse`, helper `Max 1 MiB. Compiled externally; SoroBox extracts metadata and compatibility.`
2. After file selected: show an inspection panel with:
   - File name, size, SHA-256.
   - `Soroban env-meta` protocol.
   - Required protocol vs selected backend protocol.
   - Compatibility result callout.
   - Interface preview: function list from the contract spec (e.g., `get() → u64`, `set(value: u64)`, `add(delta: u64) → u64`).
   - Optional editable fields: display name, version/label, source reference URL/path (as reference only).
3. Footer actions: `Cancel`, `Save artifact`, `Save and deploy to Private sandbox A` (primary). If incompatible, `Save and deploy` is disabled; show `Save artifact for another backend` if allowed.

**Incompatible example for mockup:** artifact `sorobox_statebox_protocol28.wasm`, hash `3a9180…5495`, declared protocol `28`, selected backend `soroban-fork 0.9.5`, backend protocol `25`. Show the exact compatibility callout from 6.4. Do not show it as a generic network error.

**Error state:** `Could not read Soroban env-meta` with file name and retry/browse action.

---

### 7.4 Contract detail

**Purpose:** Inspect a contract artifact/deployment and initiate typed calls.

**Header:** Contract icon, name (`statebox`), type `WASM artifact`, SHA-256 chip, protocol chip, compatibility chip. Actions: `Deploy to environment`, `Call function`, `…`.

**Tabs:** `Overview`, `Functions`, `Deployments`, `Saved invocations`, `Evidence`.

- **Overview:** description/label, hash, size, protocol, source reference, spec extraction status. A small `Compatibility` card shows required vs backend protocol and remediation if incompatible.
- **Functions:** list each function as a row with name, inputs typed, return type, and `Call` action. For `statebox`: `get() → u64`, `set(value: u64) → void`, `add(delta: u64) → u64`. For `consumer`: `eligible(oracle: address, threshold: i128, max_age: u64) → bool`.
- **Deployments:** table: Environment/runtime, Contract ID, Scope (`Private`, `Public testnet`), Observed WASM hash, Deployed at, Receipt/transaction reference, Status. Private deployments show local receipt chip; public deployments show public testnet chip.
- **Saved invocations:** saved typed calls with actor, mode chip and function; `Run` action.
- **Evidence:** recent invocation/run results involving this contract.

**Invocation drawer (side sheet):**
- Title: `Call function · set`.
- Mode segmented control: `Simulate` (default) / `Apply` (disabled or hidden on public), with helper text explaining the difference.
- Environment selector; actor selector; typed argument fields.
- Advanced toggle: `Use explicit SCVal/XDR` with base64 textarea and server-side validation message.
- Result panel after running: status, return value, state read hint, receipt/evidence label; for simulation `No state committed`.
- For public testnet reads: `Simulate` is read-only preview; `Submit to testnet` requires signer and confirmation.

---

### 7.5 Add deployed contract reference modal

- Title `Add deployed address`.
- Network selector: `Public Stellar testnet` only in P0; private addresses are created through deployment not import.
- Address input with validation.
- `Read spec` action (server-side); shows contract ID, observed WASM hash, protocol, functions preview, and `Read-only` badge.
- Note: `This adds a reference. Local execution still requires a compatible private deployment.`
- Actions: `Cancel`, `Save reference`.

---

### 7.6 Environments list

**Purpose:** Show where execution can happen and runtime health.

**Header:** `Environments`, subtitle `Private sandboxes and public network contexts.` Action: `New private environment`.

**Cards/list rows:**
1. **Private sandbox A** — teal `Private sandbox` badge, `Running` status dot, `Protocol 25`, `Trusted` amber chip, worker `worker-a-…`, ledger `6233960`, expires `in 4m 12s`, `Reset`, `Open`.
2. **Private sandbox B** — `Stopped` or `Expired`, `Protocol 25`, `Trusted`, `Start fresh`, `Open`.
3. **Public Stellar testnet** — violet `Public testnet` badge, `Protocol 30`, `Signer required`, approved endpoint label `soroban-testnet.stellar.org`, `Configured`, `Open`.

**Status strip/helper:** `Private runtimes are ephemeral. Reset creates a new worker with clean state; run history is preserved.`

**Empty state:** `No private environments yet. Start a sandbox to deploy and call compatible WASM.` CTA `Start private environment`.

---

### 7.7 Private environment detail / runtime

**Purpose:** Inspect and control one disposable private worker, its capabilities and isolation evidence.

**Header:** `Private sandbox A`, teal `Private sandbox` badge, `Running` status, actions: `Reset environment` (primary/secondary caution), `Stop runtime`, `…`.

**Trusted banner** immediately below header (6.3).

**Status cards row:**
- **Backend:** `soroban-fork 0.9.5` · Protocol `25` · commit short `4c4241…` (pinned).
- **Runtime:** Worker ID `a-…`, container short ID, ledger `6233960`, started `20:24:15`, expires `20:29:15`.
- **Authorization:** `Trusted` · `Unsigned local envelopes accepted` · `Not verified signing`.
- **Isolation:** `Internal network only` · `Read relay active` · `No published worker port`.

**Main area tabs:**
- **Overview:** environment details, supported capabilities, reset/teardown.
- **Capabilities:** table with sections `Supported` and `Unsupported`.
  - Supported: Upload WASM, Deploy contract, Simulate read/call, Apply private write, Read selected state, Fund native XLM on managed sandbox actor, Local test oracle via typed contract call.
  - Unsupported with explanations and disabled-style rows: raw storage/code edits, classic trustline or Soroban token overrides, generic ledger clock control, checkpoint/revert, historical replay, verified local signatures.
- **Routing & containment:** human-readable cards: `Worker egress: blocked` · `Read relay: getNetwork, getLatestLedger, getLedgers, getLedgerEntries only` · `Write methods denied locally` · `Public deployment absence: not found` (read-only check). Show last verified time.
- **Activity:** provisioning/teardown log, recent local receipts and state changes for this runtime. Not a raw wall of logs; collapsible raw log.

**Reset modal:**
- Title `Reset Private sandbox A?`
- Body: `This stops the current worker, creates a fresh runtime with the same actor/deployment salt, and discards local state. Run history and saved scenarios remain. Local receipts from the old runtime will not be found.`
- Actions: `Cancel`, `Reset environment` (primary caution).
- After confirm: inline **Provisioning** state with checklist:
  - Starting isolated worker container
  - Starting read-only relay
  - Checking network passphrase and protocol
  - Ready · new worker ID
- Failure state: `Worker failed to start`, reason, `Cleanup completed. No containers or networks remain.` with `Retry`.

**Capability boundary example:** If a user tries `Edit raw storage`, button is disabled with tooltip/inline note `Unsupported on this backend` and link to `Capabilities`.

---

### 7.8 Actors & variables

**Purpose:** Manage sandbox/testnet identities, typed reusable values and captured observations, separate from secrets.

**Tabs:** `Actors`, `Variables`, `Observations`.

**Actors tab:**
- Section `Private sandbox actors`:
  - `sandboxOperator` — teal `Sandbox` chip — public key `G…` — `Signing material discarded` — used by `Private sandbox A`.
- Section `Public testnet actors`:
  - Table: Role, Label, Public address, Signer status, Funding/readiness, Used by.
  - Sample roles: `deployer`, `funder`, `provider`, `approver`, `releaseSigner`, `recipient`.
  - Readiness examples: `Funded · XLM`, `USDC trustline ready`, `Signer configured` (green), `Signer missing` (amber), `Funding required` (amber).
  - No secret values; a `Configure signer` action opens a server-side configuration modal with only status/reference fields.
- Add actor button: `Add testnet actor` / `Add sandbox actor` (sandbox actor creation may be app-managed).

**Variables tab:**
- Table: Name, Type, Value, Scope, Source, Used by, Updated.
- Sample variables:
  - `thresholdBps` · `u32` · `9000` · Scenario `Reflector price conditions`
  - `maxAgeSeconds` · `u64` · `7200`
  - `baselinePrice` · `i128` · `4770010087415660149`
  - `decimals` · `u32` · `14`
  - `escrowAmount` · `i128` / decimal amount label · `100.0000000 USDC` (show unit explicitly)
  - `engagementId` · `string` · `mockup-engagement-001`
- Add variable modal with type selector, canonical value input, validation message, scope and optional description. For advanced values, `Use SCVal/XDR` toggle with base64 input.
- Secrets are shown only as `Secret reference · server-side` with no value.

**Observations tab:**
- Table/card of captured observations:
  - `BTC/USD` · `Reflector exchanges oracle` · `Public testnet` · `Protocol 30` · ledger `6147617` · price `4770010087415660149` · decimals `14` · source timestamp `1796761500` · captured `1796761736` · return XDR present.
  - Tags: `Captured observation`, `Read-only`, `Verified source` (only if actually verified; otherwise `Observed`).
- Detail drawer: raw return XDR, contract address, WASM hash, ledger, source/capture time, and `Use in scenario` action.

---

### 7.9 Integrations library

**Purpose:** Install curated protocol packages as actual operations and scenario templates, not link cards.

**Header:** `Integrations`, subtitle `Install versioned protocol operations and reusable scenario templates.`

**Cards (two primary):**

1. **Reflector**
   - Oracle / price feeds.
   - Version `0.1.0`.
   - Supported modes: `Private sandbox` (local test oracle + consumer), `Read-only capture` (public testnet).
   - Status: `Installed` or `Available`.
   - Chips: `Read-only capture`, `Local test oracle`, `Scenario template`.
   - Actions: `Open`, `Install` / `Installed`.
2. **Trustless Work**
   - Escrow lifecycle.
   - Version `0.1.0`.
   - Supported mode: `Public testnet` only (signed).
   - Prerequisites status: `API key: Configured` or `Missing`; `Roles: 2/6 ready`; `USDC trustlines: 3/6 ready`.
   - Status: `Installed · Needs setup` (amber) or `Installed · Ready` (green).
   - Actions: `Open`, `Install` / `Configure`.

A small section `Custom contracts` explains that uploaded WASM contracts use the same typed execution path; do not make it look like a third-party marketplace.

**Install flow (drawer/modal):**
- Header: integration name, version, source link, license/credits.
- `What gets installed`: operations, variables, scenario templates.
- `Prerequisites` checklist with green check / amber warning / link to fix.
- `Install` action. On success: confirmation toast and `Open scenario template`.

---

### 7.10 Integration detail — Reflector

**Purpose:** Show the installed Reflector package, capture provenance and open the scenario template.

**Header:** `Reflector`, `Oracle`, version `0.1.0`, source link, status `Installed`.

**Sections:**
- **Modes:** `Public read-only capture` (blue/read chip) and `Private sandbox fixture` (teal chip). Explain: `Read real quotes from testnet, then seed a compatible local test oracle.`
- **Operations:** `Capture quote`, `Prepare local fixture`, `Use in scenario`. Write operations for the local oracle use `contract.apply` in the scenario, not a special bypass.
- **Latest observation card:** BTC/USD, price, decimals, source timestamp, captured time, ledger, contract, hash. Include `Captured observation` and `Read-only` tags.
- **Scenario template card:** `Reflector price conditions` — `11 steps`, `Private sandbox`, baseline → shock → stale → threshold rerun. Action `Open template`.
- **Provenance note:** `The local oracle is a SEP-40-compatible test fixture, not production Reflector. Synthetic changes are labeled.`

---

### 7.11 Integration detail — Trustless Work

**Purpose:** Make public-testnet prerequisites and signing readiness unmistakable before any transaction is attempted.

**Header:** `Trustless Work`, `Escrow`, version `0.1.0`, `Public testnet` violet badge, `Signer required` violet/outline chip, status `Needs setup` or `Ready`.

**Configuration checklist card:**
- `Server-side API key` — `Configured` / `Missing` (never display key value).
- `Approved testnet RPC` — `soroban-testnet.stellar.org`.
- `Roles`: `deployer`, `funder`, `provider`, `approver`, `releaseSigner`, `recipient` with public addresses and signer status.
- `Test assets`: `USDC SAC` address, observed decimals `7`, funding/trustline readiness per actor.
- `Escrow ABI`: `Verified` / `Needs verification` with observed WASM hash and protocol.

**Warning/blocker panel when not ready:** `Public flow blocked: missing testnet API key` with precise prerequisite and `Configure services` action. Do not show a `Run` button as enabled if prerequisites are missing.

**Scenario template card:** `Trustless Work single-release escrow` — `Public testnet`, `Signed`, steps: create, fund, complete milestone, approve, wrong-role rejection, release. Show `Requires setup` if blocked.

---

### 7.12 Scenarios list

**Purpose:** Open, create, run and compare ordered scenarios.

**Header:** `Scenarios`, subtitle `Ordered multi-step tests with typed inputs and assertions.` Actions: `New scenario`, `From template`.

**List/table columns:** Name, Environment requirement (`Private sandbox` / `Public testnet`), Steps count, Last run status, Last run time, Updated, Actions (`Open`, `Run`, `…`).

**Sample rows:**
- `Private state sanity` — Private sandbox — 8 steps — `PASS` — last run 2 min ago.
- `Reflector price conditions` — Private sandbox — 11 steps — `PASS` — last run 12 min ago.
- `Trustless Work single-release escrow` — Public testnet — 6 steps — `BLOCKED · Needs setup` or `PASS`.
- Maybe `Threshold 6500 rerun` as a saved scenario revision or a separate row, with a `Revision` chip.

**Empty state:** `No scenarios yet. Start from a template or create an empty scenario.` CTAs.

---

### 7.13 Scenario editor

**Purpose:** Compose and edit a linear ordered scenario with typed inputs, references, assertions and expected failures.

**Header:**
- Breadcrumb `Scenarios / Reflector price conditions`.
- Editable title, revision chip `v3`.
- Environment requirement badge: `Private sandbox` (teal) and `Trusted`.
- Actions: `Save` (primary if dirty), `Run scenario` (primary; split button with `Run in fresh environment` maybe), `…` menu (`Duplicate`, `Export` [P1], `Delete`).
- Dirty-state indicator `Unsaved changes`.

**Main layout:**
- **Left column (320–360px): Scenario steps**
  - Section label `Steps · 11`
  - Ordered vertical list of step cards (6.8), with drag handles and an `+ Add step` button at bottom.
  - Step list is scrollable independently.
  - Each step shows step ID (e.g., `deployOracle`, `deployConsumer`, `callBeforeSeed`, `seedBaseline`, `baseline`, `shock`, `stale`) with operation label and mode chip.
  - Steps with validation issues show a small amber dot and inline message.
- **Middle column (flex): Selected step configuration**
  - Header: `Edit step · baseline`, operation selector, mode chip.
  - Fields:
    - Step ID (e.g., `baseline`).
    - Operation (`contract.apply`, `contract.simulate`, `contract.deploy`, `sandbox.fund-native`, `reflector.capture`, `reflector.prepare-fixture`, `assert`).
    - Actor selector (`sandboxOperator`, `funder`, etc.).
    - Target contract (chip: `From steps.deployConsumer.contractId`).
    - Function name (`eligible`) and typed arguments list.
      - Argument 1: `From steps.deployOracle.contractId` (address chip with source path).
      - Argument 2: `From steps.prepareFixture.threshold` (i128 chip).
      - Argument 3: `From variables.maxAgeSeconds` (u64 chip).
    - `Add argument` / `Use literal / Reference` toggle.
    - `Expect` section: status `Success` (or `Failure`), assertions list with `+ Add assertion`, operator (`eq`, `lt`, `lte`, `gt`, `gte`), output (`returnValue`), typed expected value (`bool true`).
    - For expected failure: phase selector (`simulation`, `signing`, `submission`, `confirmation`, etc.) and stable error code field with helper `Only passes when phase and recognized code match`.
  - Validation inline errors: unknown reference, forward reference, type mismatch, missing required input.
- **Right rail / inspector summary (optional, ~280px): Scenarios variables & preflight**
  - `Variables` card with editable typed values (`thresholdBps 9000`, `maxAgeSeconds 7200`); changing displays `Creates new run inputs; prior reports remain unchanged`.
  - `Preflight` card: `Ready to run` or list of blockers (`Step 4: missing actor`, `Environment offline`). Shows `11 steps · 1 write path · Private sandbox`.
  - `Last run` mini card with `PASS`/`FAIL` and `Open run`.

**Specific mockup scenario content (Reflector price conditions):**
1. `fundActor` — `sandbox.fund-native` — sandboxOperator — Fund native XLM.
2. `deployOracle` — `contract.deploy` — oracle WASM — returns `contractId`.
3. `deployConsumer` — `contract.deploy` — consumer WASM — returns `contractId`.
4. `callBeforeSeed` — `contract.simulate` — consumer `eligible(...)` — expect `bool false`.
5. `seedBaseline` — `contract.apply` — oracle `put(price, timestamp)` — synthetic fixture input.
6. `baseline` — `contract.apply` or `contract.simulate` — consumer `eligible(...)` — expect `bool true`.
7. `shock` — `contract.apply` — oracle `put(shockedPrice, baselineTimestamp)` — expect success; then `shockCheck` consumer `eligible(...)` expect `bool false`.
8. `stale` — `contract.apply` — oracle `put(baselinePrice, staleTimestamp)`; then `staleCheck` expect `bool false`.
9. `thresholdRerun` — saved threshold `6500` on a fresh worker; baseline `true`, shock `true`, stale `false`.

For the editor mockup, show the `baseline` step selected, with `From steps.deployOracle.contractId` and `From steps.prepareFixture.threshold` chips clearly visible. Show the step list with mode chips: Deploy/Apply/Simulate/Assert.

---

### 7.14 Run inspector

**Purpose:** The primary evidence surface. A user must be able to answer: what ran, where, with what inputs, what changed, what failed, what passed, and what remains committed.

**Header area:**
- Breadcrumb `Runs / Reflector price conditions · Run #24`.
- Title: `Reflector price conditions`.
- Badges: `Private sandbox` teal, `Trusted` amber, `Protocol 25`, `Scenario v3`.
- Disposition pill: `PASS` green / `FAIL` red / `BLOCKED` amber / `PENDING` blue-amber.
- Metadata row: `Started 20:24:15 UTC` · `Duration 23.1s` · `Run ID 20261213202415-1bvhou` · `Backend soroban-fork 0.9.5`.
- Actions: `Run again`, `Compare` (P1, maybe disabled/soon), `Export` (P1), `…`.

**Run summary strip:**
- `Steps 11/11 passed` or `9 passed · 1 failed · 1 skipped`.
- `Assertions 7/7 passed`.
- `Teardown Clean` (green) or `Teardown failed` (red) with details.
- `Authorization Trusted` / `Signed` for public.
- `Environment runtime` short worker ID (private) or network endpoint (public).
- Optional `Source observation` card for Reflector: captured quote metadata and `Synthetic inputs` tag for local overrides.

**Main layout: three regions**
1. **Left: ordered step timeline** (scrollable). Each card shows:
   - step number, step ID, operation, mode chip, actor.
   - execution status + assertion status.
   - one-line output/error summary.
   - selected step highlighted.
   - skipped steps visually muted with `Skipped because step 7 failed`.
2. **Center: selected step detail** (6.9). For the main mockup, show `baseline` step:
   - Inputs: `oracle` = `From steps.deployOracle.contractId` → `CC…`, `threshold` = `i128 4293009080000000000` (or computed display), `max_age` = `u64 7200`.
   - Output: `bool true`.
   - Evidence: `Private receipt` chip `f0a243…1a799` · ledger `6233960` · `Local worker reference — not a public transaction` tooltip.
   - State reads table: before/after where relevant.
   - Assertions: `returnValue eq bool true` — `PASSED`.
   - Resource estimate panel: `minResourceFee` as `Estimate · 4673 stroops` or `Unavailable on this backend` with an info tooltip. Never show fake exact network fee.
3. **Right: run context rail** (collapsible):
   - Environment card: `Private sandbox A`, `Trusted`, `Protocol 25`, worker short ID, ledger.
   - `Inputs snapshot` card with scenario variables and source observation summary.
   - `Receipts` list with private receipt chips.
   - `Teardown` card: worker/relay/network `Removed` checks.
   - `Capabilities / limitations` note: `No getEvents endpoint; ledger deltas unavailable; state reads are explicit.`

**Expected-failure mockup variant (Trustless Work wrong role):**
- Step card shows mode `Simulate` (or execution path used), `Execution: FAILED` red pill, `Assertion: PASSED` green pill.
- Detail panel shows:
  - Error phase chip `Simulation` (or actual phase).
  - Stable error code `ContractError(4)` (only if verified for deployed ABI; label `Matched expected failure`).
  - Body: `Wrong release role rejected by the deployed escrow contract. Release flag and balances unchanged.`
  - State reads: `released = false` before/after; balances unchanged.
  - Assertion row: `Expected failure matches phase simulation and code ContractError(4)` — `PASSED`.
- Later steps: if the expected failure is configured to stop or continue, show skipped status appropriately.

**Pending / ambiguous submission variant:**
- Top amber/blue callout: `Submission outcome pending. Transaction hash 0x… was recorded before sending. SoroBox is looking up the original hash; do not resubmit until the lookup resolves.`
- Primary action `Check status` instead of `Run again`; `Retry` disabled with tooltip.
- Step shows `Pending` execution status, `Assertion: Not run`. Persistent hash, timestamp, destination.

**Unsupported / blocked variant:**
- Step or action card with amber `Unsupported on this backend` banner, `Capability: raw storage editing`, `Remediation: use a qualified backend or a normal typed contract call.` Button disabled with explanation.

**Failure variant:**
- Step card `FAILED`; detail shows phase, error key/code, readable detail, collapsible raw diagnostic.
- Header summary shows earlier writes remain committed; skipped later steps listed.
- No automatic rollback claim.

---

### 7.15 Run history (Runs list)

**Header:** `Runs`, subtitle `Immutable snapshots of scenario inputs, execution results and evidence.` Filters: scenario, environment, status, date.

**Table columns:** Run ID, Scenario, Environment, Mode/authority, Disposition, Steps passed/failed/skipped, Started, Duration, Actions (`Open`, `Compare`).

**Rows:** Baseline PASS, Price shock PASS, Stale quote PASS, Threshold 6500 rerun PASS, Trustless Work escrow PASS/BLOCKED, etc. Show that earlier reports retain their original inputs after a scenario edit.

**Empty state:** `No runs yet. Open a scenario and run it in a private sandbox or on public testnet.`

---

### 7.16 Run comparison (P1)

A clean side-by-side compare page:

- Header: `Compare runs` with two run selectors (`Run #23` vs `Run #24`).
- Summary strips: Environment, Protocol, Authorization, Scenario revision, Threshold (`9000` vs `6500`), Disposition.
- Step comparison rows: step ID, left status/result, right status/result, changed indicator.
- Highlight `shock` result changed from `bool false` to `bool true` while `stale` remains `bool false`; show note `Fresh worker recreated from fixture inputs`.
- Include a subtle note: `Earlier runs remain immutable.`

---

### 7.17 Settings / connections

Minimal but necessary for a self-hosted app:

- **Workspace:** name, description, workspace ID.
- **Approved endpoints:** public testnet RPC endpoint displayed as configured server-side value `https://soroban-testnet.stellar.org`; no user-supplied per-request URL overrides. Maybe a read-only field + `Last checked` status.
- **Integration connections:** Reflector/Trustless Work credential status (`Configured`, `Missing`) with instructions to set server-side environment variables; never show secret values.
- **Worker defaults:** private sandbox limits summary (`1 MiB artifact cap`, `1 CPU`, `512 MiB RAM`, `64 PIDs`, `20s RPC call`, `60s startup`, `5 min run`, `2 concurrent private workers`).
- **Cleanup:** `Remove interrupted SoroBox workers` action with caution and audit result.
- **About:** version, pinned backend, license/attribution notice.

---

### 7.18 Future product surfaces (roadmap / optional frames)

If Kite produces extra frames beyond P0, keep these clearly labeled as future-ready, not active P0 features:

- **Multiple workspaces** — workspace switcher with separate artifacts, scenarios and history; copy template behavior.
- **Portable scenario export/import** — JSON/YAML definition preview with credential-free warning and schema version.
- **Verified private signing** — authorization mode badge changes to `Verified local signatures`; show accepted/rejected signer cases.
- **Connected forks & captured replay** — import contract/dependencies from approved read source; provenance panel; `Upstream reads disabled` indicator.
- **Checkpoints & branches** — save state checkpoint, branch list, restore confirmation, backend/clock metadata.
- **Historical replay** — `As of ledger` selector only with a qualified provider; clearly show `Latest state` vs `Historical state`.
- **Advanced sandbox controls** — scoped storage/balance/code overrides behind explicit capability gates and audit records.
- **Automation/CI** — schedule/run scenario, CLI status, API token references (never plaintext).
- **Community package publishing** — versioned package manifest, source, supported modes, verified operations.
- **Hosted teams/admin** — workspace membership, quotas, retention, audit logs.

Do not mix future capabilities into the P0 screens as if they are available. Where a future control appears in a P0 mockup, show it disabled with `Planned` or `Unavailable on this backend` labels.

---

## 8. Core flows with realistic mockup content

### Flow A — Private state and isolation (P0 foundation)

Use this flow to populate the Overview, Environments, Contract detail and Run inspector frames.

**Workspace:** `Protocol Lab`
**Environment:** `Private sandbox A` · `Private sandbox` · `Protocol 25` · `Trusted`
**Scenario:** `Private state sanity` (from contract `statebox`)
**Flow steps:**
1. Start two isolated workers A and B. Both show `Protocol 25`, `Trusted`, no published host ports, read relay active.
2. Upload/deploy `statebox` on both: same WASM hash `aa41fc…c7f2`, same contract `CCP5UBY7…DNPU` (ephemeral actor/salt in a fresh run).
3. Worker A reads `get()` → `u64 0`.
4. Simulate `set(42)` on worker A → result card says `Simulation only`; next read still `0`.
5. Apply `set(42)` → private receipt `f0a243…1a799`; next read `42`.
6. Apply `add(8)` → return `50`; next read `50`.
7. Worker B still reads `0` while worker A reads `50`.
8. Reset worker A → new worker, same contract address, `get()` → `0`, old receipt lookup `NOT_FOUND`.
9. Incompatible Protocol 28 artifact rejected with required `28` vs backend `25` remediation.
10. Routing evidence panel: worker direct internet/public RPC unreachable; relay denies `sendTransaction`; public testnet footprint absent; teardown clean.

### Flow B — Reflector price conditions (P0 first real integration)

**Environment:** `Private sandbox` · `Trusted` · `Protocol 25`
**Integration:** `Reflector 0.1.0` installed with read-only capture.
**Scenario:** `Reflector price conditions`
**Sample observation:** BTC/USD, price `4770010087415660149`, decimals `14`, source timestamp `1796761500`, capture time `1796761736`, ledger `6147617`, protocol `30`, contract `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`, WASM hash `25fc3060…a81439`.
**Local fixture values:** `baselinePrice` from observation; `thresholdBps = 9000`; `maxAgeSeconds = 7200`; baseline fixture timestamp derived from worker clock and captured age; `shockedPrice = baselinePrice × 7000 / 10000`; stale timestamp = worker timestamp − maxAgeSeconds − 1. All local fixture values tagged `Synthetic input`.
**Expected result cards:**
- Before seeding: consumer `eligible(...)` → `bool false` (no quote).
- Baseline: consumer → `bool true`.
- 30% shock at 9000 bps: consumer → `bool false`.
- Stale quote with restored price: consumer → `bool false`.
- Changed threshold rerun at 6500 bps on a fresh worker: baseline `true`, shock `true`, stale `false`.

### Flow C — Trustless Work signed escrow (P0 complete hackathon product)

**Environment:** `Public Stellar testnet` · `Protocol 30` · `Signed` / `Signer required`
**Integration:** `Trustless Work 0.1.0`, prerequisite status `Ready`.
**Scenario:** `Trustless Work single-release escrow` with steps Create, Fund, Complete milestone, Approve milestone, Wrong release role rejection, Release funds.
**Evidence treatment:**
- Every state-changing step shows a `Submit to testnet` violet chip and requires a signer label.
- Confirmed steps show `Public testnet tx` violet chips with explorer links only after final status.
- Wrong-role rejection: execution `FAILED` + assertion `PASSED`, matched phase/code, and state shows release flag/balances unchanged.
- Release shows escrow balance, recipient delta after fees/rounding, and confirmed public hash.
- If API key/signing prerequisites are missing, show `Blocked · Needs setup` with exact missing prerequisites instead of a fake run.

### Flow D — Edit a parameter and rerun

- Open `Reflector price conditions`, change `thresholdBps` from `9000` to `6500`, and click `Run scenario`.
- Run dialog/summary: `This will create a fresh private environment and a new run. The prior run remains unchanged.` Primary `Run in fresh environment`.
- New run header shows `Scenario v4` or `Inputs modified`, fresh worker ID, and changed result for shock (`false` → `true`) while stale stays `false`.
- Run history row keeps both runs; comparison page highlights only changed inputs/outcomes.

### Flow E — Failure diagnosis and capability rejection

- Scenario fails unexpectedly at `shock`: step card red `FAILED`, later steps grey `SKIPPED`, header says `Earlier writes remain committed`.
- Detail panel shows phase `apply`, backend code, readable detail, raw diagnostic collapsed, and state reads before/after.
- If user tries to add an unsupported raw-storage override, the add-step menu shows the operation greyed with `Unsupported on this backend` and a tooltip/inline explanation; server-side rejection is represented with the same message if attempted via API.

---

## 9. Sample workspace data for mockup

Use this content so all frames feel like one coherent product. This is design sample data; do not present it as a new independent execution record.

### Workspace

- Name: `Protocol Lab`
- Description: `Private Soroban state experiments and protocol integration tests.`
- Workspace ID: `ws_demo_01`

### Contracts

| Name | Type | Hash / Address | Protocol | Compatibility | Deployments |
| --- | --- | --- | --- | --- | --- |
| `statebox.wasm` | WASM artifact | `aa41fcb4…c7f2` | 25 | Compatible | Private sandbox A, B |
| `oracle.wasm` | WASM artifact | Protocol 25 | 25 | Compatible | Private sandbox A |
| `consumer.wasm` | WASM artifact | Protocol 25 | 25 | Compatible | Private sandbox A |
| `Reflector exchanges oracle` | Public reference | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | 30 upstream | Read-only | — |
| `Trustless Work Escrow` | Public reference | `C…demo escrow reference` | 30 upstream | Public testnet | — |

For the incompatible-upload modal, use the real protocol-28 probe artifact: `sorobox_statebox_protocol28.wasm`, hash `3a9180bc…5495`, declared protocol `28`.

### Environments

- `Private sandbox A`: teal; `Running`; backend `soroban-fork 0.9.5`; protocol `25`; authority `Trusted`; worker `worker-a-20261213`; ledger `6233960`; relay `Read-only · 4 methods`; worker port `None`.
- `Private sandbox B`: teal; `Stopped` or `Expired`; protocol `25`; authority `Trusted`; state `Clean`.
- `Public Stellar testnet`: violet; `Configured`; protocol `30`; `Signer required`; endpoint `soroban-testnet.stellar.org`.

### Actors

- `sandboxOperator` — private sandbox — public `GBVIM3YTL452WZJGNV5NAQ7GITWHAJI3W4OPCNOBXY6H5GSAAQYZVZUE` — `Signing material discarded`.
- `deployer`, `funder`, `provider`, `approver`, `releaseSigner`, `recipient` — public testnet roles — public addresses shown as short `G…`; readiness chips `Funded`, `USDC trustline ready`, `Signer configured` / `Signer missing`. Use illustrative short addresses, not real secrets.

### Variables

- `thresholdBps` — `u32` — `9000` (changed to `6500` in rerun)
- `maxAgeSeconds` — `u64` — `7200`
- `baselinePrice` — `i128` — `4770010087415660149`
- `decimals` — `u32` — `14`
- `escrowAmount` — `i128` / `USDC 7 decimals` — `100.0000000`
- `engagementId` — `string` — `mockup-engagement-001`

### Integrations

- `Reflector 0.1.0` — installed — private fixture + read-only capture — latest captured BTC/USD observation.
- `Trustless Work 0.1.0` — installed — public testnet signed escrow — `Needs setup` or `Ready` depending on the frame; if showing `Ready`, mark sample roles/balances as sample.

### Scenarios

- `Private state sanity` — Private sandbox — 8 steps.
- `Reflector price conditions` — Private sandbox — 11 steps.
- `Trustless Work single-release escrow` — Public testnet — 6 steps.

### Sample receipts and state values

For the primary private run (`20261213202415-1bvhou`):

- Contract: `CCP5UBY7TRJP7XH34TJQ7F4XZE7AWXHJRZOOXISOWMC66XYDCH4PDNPU`
- `statebox` initial read: `u64 0`
- Simulate `set(42)` → next read `u64 0`
- Apply `set(42)` private receipt: `f0a24386359ce56994d723aa4073e4db5dc2f333a29d35e977cee2564f21a799`
- Apply `add(8)` return `u64 50` and next read `u64 50`
- Worker B read: `u64 0`
- Reset read: `u64 0`; old receipt lookup `NOT_FOUND`

For public testnet frames, use clearly marked sample placeholders such as `Sample tx hash · a3f9…c21e` and `Escrow address · C…demo` unless a real verified hash is available. Do not create fake explorer URLs that look real; show the explorer link component with `Demo`/`Sample` styling or omit the link until real data exists.

---

## 10. Mockup frame list and priority

Ask Kite for at least these frames. Keep one consistent workspace and sample data across all frames.

| # | Frame | Priority | Must show |
| --- | --- | --- | --- |
| 1 | Workspace overview — populated | P0 | Environment status cards, recent runs, installed integrations, mode/authority labels |
| 2 | Workspace overview — empty/onboarding | P0 | Upload WASM, install Reflector, open sample scenario checklist |
| 3 | Contracts library | P0 | Table with artifact/public reference types, hashes, protocol, compatibility, deployments |
| 4 | Upload WASM modal — compatible | P0 | Dropzone, hash, protocol 25, ABI preview, save/deploy CTAs |
| 5 | Upload WASM modal — incompatible | P0 | Protocol 28 vs 25 rejection and remediation, deploy disabled |
| 6 | Contract detail — statebox | P0 | Overview, function list, deployments, invocation drawer with Simulate/Apply |
| 7 | Environments list | P0 | Private sandbox A/B, public testnet, status/authority badges |
| 8 | Private environment detail | P0 | Trusted banner, backend/protocol, runtime/limits, capabilities, routing/containment, reset |
| 9 | Environment reset / provisioning / failure | P0 | Confirmation copy, provisioning checklist, cleanup failure/success state |
| 10 | Actors & variables | P0 | Sandbox/testnet actors with readiness, typed variables, captured observation |
| 11 | Integrations library | P0 | Reflector and Trustless Work cards with modes, status, prerequisites |
| 12 | Integration detail — Reflector | P0 | Observation metadata, modes, operations, scenario template card |
| 13 | Integration detail — Trustless Work | P0 | Public testnet/signer labels, prerequisite checklist, blocked/ready state |
| 14 | Scenarios list | P0 | Saved scenarios, templates, last run status, environments |
| 15 | Scenario editor — Reflector price conditions | P0 | Ordered step list, selected step config, typed refs, assertions, variables/preflight |
| 16 | Run inspector — Reflector baseline PASS | P0 | Run header, step timeline, selected step output, private receipt, state read, assertion, teardown |
| 17 | Run inspector — shock/stale outcomes | P0 | Three result cards/step states: baseline true, shock false, stale false; synthetic-input tags |
| 18 | Run inspector — expected rejection | P0 | `FAILED` execution + `PASSED` assertion, matched phase/code, unchanged state reads |
| 19 | Run inspector — pending/ambiguous submission | P0 edge | Hash recorded before send, lookup action, resubmit disabled |
| 20 | Run inspector — capability/blocked error | P0 edge | Unsupported backend action, remediation, disabled CTA |
| 21 | Trustless Work scenario + public run | P0 complete | Public testnet/signed labels, public tx evidence, explorer-link treatment, role readiness |
| 22 | Run history | P0/P1 | Immutable runs, status, inputs/revision, compare entry point |
| 23 | Run compare — 9000 vs 6500 bps | P1 | Side-by-side inputs/results, shock changed false→true, stale remains false |
| 24 | Settings / connections | P0 minimal | Approved endpoint, integration credential status, worker limits, cleanup |
| 25 | Future surfaces board | Future | Clearly labeled roadmap cards for checkpoints, historical replay, verified signing, CI, teams |

If Kite can only produce a smaller set, prioritize frames **1, 3–5, 7–8, 11–12, 15–16, 18, 21**.

---

## 11. Microcopy and labels

Use these exact strings where applicable.

### Primary actions

- `Upload WASM`
- `Add deployed address`
- `Start private environment`
- `Reset environment`
- `Stop runtime`
- `Deploy to environment`
- `Call function`
- `Simulate`
- `Apply`
- `Submit to testnet`
- `Run scenario`
- `Run in fresh environment`
- `Run again`
- `Open run`
- `Compare`
- `Install`
- `Configure`
- `Open template`
- `Add step`
- `Add assertion`
- `Save`

### Trusted private disclaimer

> **Trusted execution.** This private backend accepts unsigned local envelopes. Use it to test contract behavior and state, not to certify signatures or Soroban authorization.

### Protocol mismatch

> **Incompatible artifact.** `sorobox_statebox_protocol28.wasm` requires Soroban protocol **28**, but `soroban-fork 0.9.5` supports protocol **25**. Upload rejected before execution. Rebuild with `soroban-sdk 25.3.2` for this backend, or select a separately qualified newer backend.

### Simulation helper

> **Simulate previews the call without committing ledger writes.** No private receipt is created and state remains unchanged.

### Apply helper

> **Apply commits this write to the selected private worker.** Later steps in this run see the new state.

### Public testnet helper

> **Submit to testnet sends a real signed transaction.** Verify the environment and signer before submitting. Keep the returned hash for lookup and confirmation.

### Expected failure copy

> **Expected failure matched.** Execution failed in phase `simulation` with code `ContractError(4)`. The assertion passed because it matched the configured expectation.

### Unexpected failure copy

> **Run stopped at step `shock`.** Earlier writes remain committed. Later steps were skipped. Review the phase and error detail before retrying.

### Pending submission copy

> **Submission outcome pending.** The original transaction hash was recorded before sending. SoroBox is checking the network for that hash. Do not resubmit until the lookup resolves.

### Reset copy

> **Reset creates a fresh environment.** The current private worker and its state are discarded; saved scenarios and run history remain. Old local receipts will not be found in the new runtime.

### Capability copy

> **Unsupported on this backend.** Raw storage editing is not exposed by the selected private backend. Use a typed contract call or select a qualified backend.

### Empty states

- Contracts: `No contracts yet. Upload compiled WASM or add a deployed testnet address.`
- Environments: `No private environments yet. Start a sandbox to deploy and call compatible WASM.`
- Scenarios: `No scenarios yet. Start from a template or create an empty scenario.`
- Runs: `No runs yet. Open a scenario and run it in a private sandbox or on public testnet.`

### Evidence badges

`Private receipt` · `Public testnet tx` · `Captured observation` · `Synthetic input` · `Simulation only` · `Estimate` · `Unavailable` · `Trusted` · `Signed` · `Signer required` · `Read-only` · `Private sandbox` · `Public testnet`

---

## 12. What to avoid in the mockup

1. **Do not** make private sandbox look like public testnet. Use distinct teal/violet badges, copy and icons.
2. **Do not** imply that `Trusted` means signed/verified authorization.
3. **Do not** label a private receipt as a public Stellar transaction hash.
4. **Do not** show explorer links for private/local receipts or unconfirmed public transactions.
5. **Do not** show secret keys, seed phrases, API keys or full credentials anywhere.
6. **Do not** show unsupported capabilities as enabled buttons without explanation.
7. **Do not** show a simulated result with state change or a receipt.
8. **Do not** show a successful call returning `false` as an execution failure.
9. **Do not** show an expected rejection as a failed test if the assertion passed.
10. **Do not** turn missing backend data into `0` or invent ledger deltas/events/fees.
11. **Do not** show automatic fallback from private failure to public testnet.
12. **Do not** use node-graph/flowchart scenario editors; use one ordered step list.
13. **Do not** add unrelated crypto dashboard widgets, token price tickers, TVL cards or wallet balances beyond the scoped helpers.
14. **Do not** fabricate a public escrow address, transaction hash or investment/price outcome as verified data. Use clearly marked sample placeholders where needed.
15. **Do not** use dark neon gradients, 3D coins, glowing cyberpunk effects or generic AI sparkle icons for serious developer actions.

---

## 13. Kite handoff checklist

Before delivering the mockup, verify:

- [ ] All frames use the same workspace `Protocol Lab`, same actors, same sample contracts and consistent sample values.
- [ ] Every action near a write clearly shows one of `Simulate`, `Apply`, or `Submit to testnet`.
- [ ] Every environment surface shows `Private sandbox` + `Trusted` or `Public testnet` + `Signer required`/`Signed`.
- [ ] Private receipts and public testnet hashes look visually different and have the right labels.
- [ ] Run inspector separates **Execution status** and **Assertion status** in both the step list and the detail panel.
- [ ] The expected-rejection screen shows execution `FAILED` and assertion `PASSED` with matched phase/code.
- [ ] The incompatible WASM screen shows required protocol `28`, backend protocol `25`, and remediation.
- [ ] Missing/unsupported data is shown as `Unavailable` or `Unsupported on this backend`, never `0`.
- [ ] The private environment detail shows isolation/relay status, limits, trusted disclosure and reset.
- [ ] The scenario editor shows typed value chips, output references, an ordered step list and preflight state.
- [ ] The Trustless Work flow shows prerequisite/readiness status before enabling testnet writes.
- [ ] Empty, loading, blocked, failed, pending and teardown states are represented in the frame set.
- [ ] No secrets or credentials appear anywhere.
- [ ] Primary frame sizes are desktop `1440 × 1024`; typography and spacing remain readable at `1024px` width.
- [ ] Future capabilities are clearly labeled as future/planned, not mixed into P0 availability.

**End of specification.**
