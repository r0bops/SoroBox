# Protocol Lab design handoff

Open [Design map](http://127.0.0.1:5187/#/design) on the running preview. With a different local port, open the URL printed by Vite and press **Shift+D**. Every numbered link maps to one of the original [Kite](https://kite.new/p/v24qz4an49cpa42e) frames. W denotes Workbench and D denotes Desktop.

## Design decisions

Use **Workbench** as the default experience for editing and debugging. Its explorer, sequence, inspector and trace keep inputs and evidence visible together. **Desktop** provides the light, task-oriented presentation. Desktop actions retain that layout wherever a matching screen exists. A Workbench-only screen opens in Workbench.

| Element | Workbench | Desktop |
| --- | --- | --- |
| Canvas and chrome | `#18191d` and `#191a1e` | `#f8fafc` and white |
| Navigation | 50 px activity bar and 224 px explorer | 232 px navy rail |
| Primary action | `#ff974d` with dark text | `#4f46e5` with white text |
| Typography | Geist for interface text, Geist Mono for data | Same fonts |
| Dialog | Dark raised surface with key-value grid | White surface with a light gray grid |

At narrow widths the explorer becomes a drawer. The shock editor stacks the inspector below the steps. Dense tables remain horizontally scrollable. Use the original 1440 × 1024 artboards as the visual reference.

Use a labeled destination, explicit action and visible result for every write. A private worker receipt belongs to the worker. A public transaction remains pending until a lookup resolves it. Mock IDs use a `mock-` or `demo-` prefix. Keep execution status and assertion status independent, particularly for expected failures.

## Walkthroughs

| Start | Actions | Expected result |
| --- | --- | --- |
| W01 | Adjust Price change, run, then open Run history | A local calculation appears with the edited input. Sample #27 retains its original trace. |
| W16 or D03 | Upload WASM and select a file, or inspect W19 and W20 | Protocol 25 is the ceiling. A rejected artifact has a remediation state. A compatible file can be saved as metadata. |
| W21 or D07 | Start sandbox B, deploy from Statebox, stop B and try again | The mock deployment is scoped to B. The stopped state offers a restart. Review cleanup and reset from W23. |
| W24 or D10 | Pick a role to fund, or edit thresholdBps and open W32 | The actor shows the added mock balance. Input review uses the override while #24 stays unchanged. |
| W29 or D27 | Install Reflector, capture a quote and open Price conditions | The preview records the operation and uses the fixed sample observation. |
| W15 or D13 | Submit, choose a mock signer and review the release | A pending record survives reload. Check status to confirm, reject or leave pending. A second submit reopens the existing preview. |
| W11 or D22 | Filter by environment, status and date, then inspect a result | Local, mock and sample rows retain distinct labels. An empty filter result offers a clear action. |
| W09 or D23 | Toggle changed rows and use either run selector | Inspect the sample pair or compare the two latest browser calculations. |
| W14 and W10 | Open the raw diagnostic | Compare an expected rejection with a failed write that skips later steps. |
| W30 or D14 | Create a scenario, add calls and assertions, reorder, replay and save | A local draft and its result survive reload. |

**Restart walkthrough** on the design map clears mock activity, runtime state, sample overrides, deployment records, mock signers and funding. It preserves workspace preferences, custom entries, imported metadata, local scenarios and their calculation history. CLI files are untouched.

## Implementation boundaries

| Source | Responsibility |
| --- | --- |
| `web/design/`, `ops/import-kite.mjs` | Generated layers, icons and shared fragments. Keep route numbers and named layers stable when regenerating. |
| `web/main.ts`, `web/design-map.ts` | Layout selection, navigation, shortcuts and screen catalog. |
| `web/ui.ts`, `web/styles.css` | Common controls, review dialogs, confirmation footers and responsive behavior. |
| `web/pages.ts`, `web/controls.ts` | Bind screen labels and layers to actions and project mock state into the active view. |
| `web/demo.ts`, `web/workflows.ts` | Mock records, destination selection, worker transitions, funding, deployment, signer and escrow states. |
| `web/history.ts`, `web/scenarios.ts`, `web/experiments.ts` | History, draft editing, integer calculations and local results. |
| `web/artifacts.ts` | Browser metadata inspection without instantiation. Exports list function names. Typed ABI panels are fixtures. |
| `vite.config.ts` | Read-only projection of the latest Checkpoint 1 report at `GET /api/checkpoint`. |

For a live implementation, replace individual workflow actions with calls to a server adapter. Keep mock events and real run evidence in separate stores. Replace fixture values only when the backend supplies those fields. Keep the sample screens available as reproducible visual states. Use the [builder specification](builder-spec.md) for runtime, credential and authorization requirements.

Run `npm run test:web` for the production browser tests. The tests include screen coverage, cross-layout navigation, mock state transitions, reload behavior, rejection paths and run filtering.
