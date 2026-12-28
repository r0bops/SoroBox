// Repository-authored HTML only. Never interpolate browser or workspace data.
type Topic = [id: string, title: string, body: string];
export interface Guide {
  group: string;
  slug: string;
  title: string;
  summary: string;
  topics: Topic[];
}

export const guides: Guide[] = [
  {
    group: 'Start here',
    slug: '',
    title: 'Meet SoroBox',
    summary:
      'Run a Soroban contract on your machine, preview a change, and turn the result into a test you can replay.',
    topics: [
      [
        'choose',
        'Choose a starting point',
        `
      <div class="doc-cards">
        <a href="/demo"><i data-icon="play"></i><b>Explore a demo</b><span>See escrow and oracle results in your browser. No Docker needed.</span><em>View demos ↗</em></a>
        <a href="/docs/quickstart"><i data-icon="terminal"></i><b>Run your first contract</b><span>Deploy Statebox, change a value and check the result on a private worker.</span><em>Start the guide →</em></a>
      </div>`,
      ],
      [
        'workflow',
        'How a private test works',
        `
      <p>Think of a contract as a program with functions and stored values. Soroban is Stellar’s smart contract platform. SoroBox gives you an isolated place to try those functions before your app relies on them.</p>
      <ol class="doc-steps">
        <li><b>Choose a contract.</b> Upload the compiled <code>.wasm</code> file. SoroBox reads its interface to build the input fields.</li>
        <li><b>Set up the environment.</b> Choose actors such as Alice and Bob, give them starting funds and deploy to a private worker.</li>
        <li><b>Check one change.</b> Read the original value, simulate a call, then decide whether to apply it. Repeat the read to verify what changed.</li>
        <li><b>Make it repeatable.</b> Save the calls as a scenario. Add assertions so a future run tells you when behavior changes.</li>
      </ol>`,
      ],
      [
        'boundaries',
        'What stays private?',
        `
      <p>Workers can read public Stellar testnet data through a relay. Deployments and writes stay inside the worker. Stopping it discards the private ledger. Saved scenarios and reports remain available.</p>
      <aside><b>Use test identities</b>Local authorization is trusted by default. You can enable source signatures in an environment. A passing call does not prove a wallet would sign it. Keep secret keys out of the workspace and exported files.</aside>`,
      ],
      [
        'further',
        'Already building on Stellar?',
        `
      <p>Go directly to <a href="/docs/scenarios">multi-contract scenarios</a>, <a href="/docs/debugging">reading a receipt</a> or the <a href="/docs/reference">capability reference</a>. If you still need to write your first Rust contract, start with <a href="https://developers.stellar.org/docs/build/smart-contracts/getting-started/hello-world">Stellar’s Hello World guide ↗</a>. Check the compiled protocol version before uploading.</p>`,
      ],
    ],
  },
  {
    group: 'Start here',
    slug: 'installation',
    title: 'Install & connect',
    summary: 'Choose the server that fits your task. Run commands from the root of the SoroBox repository.',
    topics: [
      [
        'browser',
        'Explore without Docker',
        `<p>Use Node.js <code>24.16.0</code> and npm <code>11.13.0</code>. Get the <a href="https://github.com/r0bops/SoroBox">repository ↗</a>, open its directory and run:</p>
        <pre>npm ci
npm run dev</pre><p>Open the address printed by Vite. Try the <a href="/demo">demo library</a>, organize project files or use a browser calculation. This server cannot deploy contracts.</p>`,
      ],
      [
        'compose',
        'Run with Docker Compose',
        `<p>From a trusted checkout on Linux or WSL2, start Docker and run the following command.</p><pre>docker compose up</pre>
        <p>Open <code>http://127.0.0.1:5191/sandbox</code> after the build. The mounted Docker socket gives the app control over the host daemon, including host file access. Keep it local. A named volume preserves projects after <code>docker compose down</code>.</p>
        <p>Run the bundled regression in a second terminal.</p><pre>docker compose exec -T sorobox npm run judge:demo</pre>`,
      ],
      [
        'worker',
        'Enable private workers',
        `<p>Install Rust and Cargo <code>1.95.0</code>, Stellar CLI <code>26.1.0</code> and Docker. Start the Docker daemon. Setup needs network access for the pinned Fork build, packages and images. Workers need Stellar testnet reads.</p>
        <pre>node --version
rustc --version
stellar --version
docker info</pre>
        <p>On a fresh checkout, install packages and prepare the worker once.</p>
        <pre>npm ci
npm run setup
npm run dev:playground</pre>
        <p>Leave the terminal running. Open the address printed by Vite on port 5191 and choose <b>Open sandbox → Playground</b>. For demo presets, run <code>npm run fixtures:compatibility</code> once to prepare external contracts, then choose <b>View demos → Open demo playground</b> on the local site.</p>`,
      ],
      [
        'servers',
        'Which server do I need?',
        `<table><thead><tr><th>Command</th><th>Use it for</th></tr></thead><tbody>
      <tr><td><code>npm run dev</code></td><td>Browser tools and recorded examples at the printed URL.</td></tr>
      <tr><td><code>npm run dev:playground</code></td><td>Private deployments and scenarios on port 5191.</td></tr>
      <tr><td><code>npm run dev:stage1</code></td><td>Machine diagnostics with two private workers on port 5190.</td></tr></tbody></table>
      <aside><b>Stay on one origin</b>Browser files depend on the hostname and port. Switching from localhost to 127.0.0.1 can make an existing workspace look empty. Use <a href="/docs/projects">project export</a> when moving between servers.</aside>`,
      ],
    ],
  },
  {
    group: 'Start here',
    slug: 'quickstart',
    title: 'Your first private call',
    summary:
      'Use the bundled Statebox contract to prove that a simulation leaves state unchanged, then save a real private write.',
    topics: [
      [
        'paths',
        'Choose one of five starting paths',
        `<p>Use the guided start panel to pick an outcome: <b>Start empty</b> creates an empty named project, <b>Upload local WASM</b> validates a compiled artifact, <b>Deployed testnet contract</b> imports verified code from a public address, <b>Bundled template</b> loads reviewed local artifacts and a draft, and <b>Restore project file</b> imports a <code>.sorobox.json</code> as a new project.</p><p>Readiness reports API, worker, Stellar CLI and Docker status through <code>/api/playground/readiness</code>; bundled template availability uses <code>/api/playground/examples</code>. Drafting stays available offline while a missing tool blocks only starting a private worker. No path starts a worker automatically.</p>`,
      ],
      [
        'prepare',
        'Prepare Statebox',
        `<p>Finish <a href="/docs/installation#worker">private worker setup</a>. In <a href="/sandbox/playground">Playground</a>, choose <b>Upload WASM</b> and select this file from the repository.</p>
      <pre>artifacts/checkpoint1/sorobox_statebox.wasm</pre>
      <p>Choose <b>Save artifact</b>. Look for <b>Deployment ready</b> and the functions <code>get</code>, <code>set</code> and <code>add</code>. Choose <b>Open in playground</b>.</p>`,
      ],
      [
        'deploy',
        'Deploy a private instance',
        `<ol class="doc-steps"><li>Choose <b>New environment</b>. Enter <b>First test</b> and keep Alice with 1,000 XLM. Save the environment.</li><li>Set the deployment alias to <b>Statebox</b> and choose Alice as deployer. Select <b>Start worker</b>.</li><li>Review the contract and select <b>Deploy privately</b>. Wait for <b>Running</b>. The function list is on the left and the state inspector is on the right.</li></ol>`,
      ],
      [
        'try',
        'Preview and apply a write',
        `<p>Keep Alice selected for every call. Use whole numbers in the value field.</p>
      <table><thead><tr><th>Action</th><th>Expected result</th></tr></thead><tbody>
      <tr><td>Read <code>get()</code></td><td>The starting value is <b>0</b>.</td></tr>
      <tr><td>Simulate <code>add(5)</code></td><td>The preview returns <b>5</b>.</td></tr>
      <tr><td>Read <code>get()</code> again</td><td>Still <b>0</b>. The preview saved nothing.</td></tr>
      <tr><td>Simulate <code>set(17)</code></td><td><code>void</code> means the function returns no value.</td></tr>
      <tr><td>Apply privately</td><td>Review the arguments and confirm the write. Look for a receipt.</td></tr>
      <tr><td>Read <code>get()</code></td><td>The inspector now shows <b>0 → 17</b>.</td></tr></tbody></table>
      <aside><b>Apply disabled?</b>Changing an input, actor, contract or function invalidates the preview. Simulate the exact call again before applying.</aside>`,
      ],
      [
        'finish',
        'Save and clean up',
        `<p>Choose <b>Save as scenario</b> to review the calls. Add an assertion for the final value, name the scenario and save. Reopen the worker from Recent runs and choose <b>Stop &amp; clean up</b>. You can <a href="/docs/scenarios">replay the scenario</a> later on a fresh worker.</p>`,
      ],
    ],
  },
  {
    group: 'Build tests',
    slug: 'concepts',
    title: 'Contracts & environments',
    summary: 'Understand the files, accounts and private state behind a test.',
    topics: [
      [
        'contract',
        'WASM, interface and instance',
        `<p>WASM is the compiled program. Its interface describes the functions, argument types and return values. A deployment creates an instance with its own contract address and state. Deploying the same WASM twice can give you two independent tokens.</p><p>Choose <b>Contracts → Upload WASM</b> for executable code. <b>Files</b> stores local copies. <b>Save address note in browser</b> saves a public reference only. It does not fetch a live contract or copy its storage.</p>`,
      ],
      [
        'environment',
        'Environment, worker and actor',
        `<p>An environment saves a list of actors and their initial XLM balances. A worker is a running, disposable private ledger built from that setup. An actor identifies who submits a call. A role label helps people read a test. Your contract must enforce the role.</p>
      <p>Starting XLM funds the native account. A new test token still needs initialization and minting. With seven decimals, <code>10000000</code> token units represent one token.</p>`,
      ],
      [
        'recipes',
        'Connect your own WASM',
        `<ol class="doc-steps">
        <li>Choose <b>Integrations → Install collection → Connect my contract</b>. For example, install Reflector to start with a local BTC/USD oracle. To build the whole plan yourself, choose <b>Environments → Configure startup</b>.</li>
        <li>Use <b>Upload local WASM</b> to save a file in Contracts, or select a registered file. Give the deployment an alias. For an address argument, choose <b>Contract · Oracle</b> to use the address allocated on each worker. Add your contract to the plan.</li>
        <li>For an initializer, select <b>Call a contract</b> and choose the actor, function and inputs. Add token funding, a trustline, a clock advance or a relay fault as needed. Check the order before saving. Relay rules take effect during worker startup, including reads before deployment.</li>
        <li>Select <b>Draft from startup</b> to turn the steps into a scenario with assertions. Or select <b>Start worker → Deploy contracts</b> for an interactive test. Constructors run in deployment order, then startup calls run once. Select <b>Open run</b> for the results.</li>
        </ol>
        <aside>Use a project export to share registered WASMs and the recipe. An offline fixture also records the upstream reads used during one scenario. Keep a checkpoint to branch from an intermediate private state.</aside>`,
      ],
      [
        'storage-explorer',
        'Read balances and change storage',
        `<p>On an active worker, choose <b>Asset balances</b> to read token amounts with decimals, or inspect classic credit balances, limits and issuer authorization. Use <b>Read worker balances</b> for native XLM.</p>
        <p>Choose <b>Storage explorer</b> and filter by deployment, value or durability. The worker can show live keys it already knows about. Read a missing key through the contract first. Inspect the raw ScVal XDR or edit an existing value. Scalars use the displayed type. Complex values use XDR.</p>
        <p>Preview, then apply. SoroBox keeps a restore point, records the edit in call order and clears pending simulations. Instance members share an expiry. Editing a member preserves the executable. Use <b>Entry lifetimes</b> to extend or restore eligible entries. On an interactive live worker, preview an extension or restoration to estimate rent in stroops using testnet settings. Code estimates include WASM memory cost. Offline previews never fetch rates. No rent is charged.</p>`,
      ],
      [
        'studio',
        'Control a private worker',
        `<ol class="doc-steps">
        <li>Open <b>Environments</b> and choose a recipe or create one. Select a saved scenario setup or a verified contract without constructor arguments. For custom inputs, choose <b>Use in Playground</b>.</li>
        <li>Select <b>Start worker</b> to fund the recipe’s actors. Use <b>Read worker balances</b> to check their XLM. Select <b>Deploy contracts</b> to run constructors. Reusing a scenario setup leaves its test steps idle.</li>
        <li>Use <b>Open run</b> to call the contract. Choose <b>Environment controls</b> in Playground to return to the same worker. <b>Save checkpoint</b> preserves a baseline for a second experiment.</li>
        <li>Advance the ledger or use <b>State overrides</b>. For example, set Alice’s balance to <code>0.5</code> XLM, preview it and confirm. Read the balances again. The original recipe stays unchanged. Each applied override saves a restore point.</li>
        <li>In <b>Snapshots</b>, branch from the baseline and compare the two workers using the selector in Environments. Stop each worker when finished. Workers expire after 15 idle minutes.</li></ol>
        <aside>Live testnet reads can span different ledgers. Checkpoints preserve private state, and later uncached reads may see newer testnet data. Use a captured fixture for offline replay.</aside>`,
      ],
      [
        'state-controls',
        'Balances, signatures and expiration',
        `<p>Run <code>bash ops/setup-playground.sh</code> after updating the checkout and start a new worker. With two actors, choose <b>State overrides → Classic credit trustline</b>. Set the holder, issuer, asset code, balance, limit and authorization. SoroBox checks the actual ledger entry after applying. This setup bypasses reserves and the public ChangeTrust operation. SEP-41 balances use a separate contract adapter.</p>
        <p>Enable <b>Verify actor signatures</b> and <b>Require a second signature</b> on the recipe. A new temporary cosigner must sign every envelope alongside the source. For a negative simulation, select <b>Expect a contract rejection</b> and <b>Omit the second signature</b>. This tests envelope admission. Your contract still needs its own role checks.</p>
        <p>Deploy <code>contracts/wasm/sorobox_lifetimes.wasm</code>, apply <code>put(42)</code> and open <b>Entry lifetimes</b>. Advance to the last live ledger of the temporary key. Its <code>temporary()</code> value should be 42. Advance one more ledger and read again to see 0. You can extend live entries and restore archived persistent entries, code or instances. Temporary keys cannot be restored this way. Keep a checkpoint if you need to rewind.</p>`,
      ],
      [
        'history',
        'Reopen a recorded testnet height',
        `<ol class="doc-steps"><li>Select a recipe, then <b>Historical state → Open recorded ledger</b>. Enter a contract address. Expand <b>Capture from Stellar testnet</b> and supply any additional dependency keys as base64 LedgerKey XDR. Use <b>Capture current height</b> for the head, or <b>Check latest height → Capture recent ledger</b> for up to 32 ledgers back. The server checks header links and reverses supported changes. Incomplete evidence stops the capture. Older heights need a saved dataset or an operator-configured, hash-pinned HTTPS archive.</li>
        <li>Select <b>Download history JSON</b>. Keep this file with the project. Later, use <b>Open history JSON</b> and pick a recorded ledger. Only older datasets with header XDR and a complete executable can run.</li>
        <li>Choose <b>Start offline worker</b>. The server checks the recorded header hash, network, close time, protocol and WASM digest. Actor balances come from your recipe. Missing dependencies fail without a live fallback. Reopen the dataset to reset.</li></ol>
        <aside>Entry inclusion relies on the recording provider. The local file checks internal consistency. It does not prove network consensus or retrieve arbitrary historical heights.</aside>`,
      ],
      [
        'inputs',
        'Choose an argument source',
        `<p>Use a literal for a fixed value, an actor reference for an account, or a deployment alias for a contract address. A saved scenario can also use a compatible earlier output. References resolve again on replay.</p>
      <p>For a vector such as <code>Vec&lt;i32&gt;</code>, choose <b>+ Add item</b> three times and enter <code>1</code>, <code>-2</code> and <code>3</code>. Use <b>JSON</b> to inspect the typed representation before editing it directly.</p>`,
      ],
      [
        'ledger',
        'Ledger sequence and time',
        `<p>A ledger sequence counts ledger closes. A timestamp measures time in seconds. <b>Worker ledger + offset</b> calculates an argument relative to the worker’s starting sequence. It does not advance the worker clock or expire storage. In an interactive session after deployment, choose <b>Advance ledger</b>. Enter the number of ledgers and the total seconds to advance. Check <b>Runtime</b> for the resulting sequence and Unix time, then read or simulate again. This invalidates the previous simulation. <b>Save as scenario</b> records relative advances. To add one in a draft, choose <b>+ Advance ledger</b>. For a replayable age check use a contract with an explicit timestamp input, as in the <a href="/docs/presets#oracle">oracle example</a>.</p>`,
      ],
    ],
  },
  {
    group: 'Build tests',
    slug: 'worker',
    title: 'Control a private worker',
    summary: 'Start from testnet, test a signer, and compare two outcomes from the same saved point.',
    topics: [
      [
        'fork',
        'Use a deployed contract',
        `<p>In <b>Contracts → Import from testnet</b>, paste the Stellar contract ID beginning with <code>C</code>. Check the ledger and SHA-256 digest. Open Playground and choose an environment. Set <b>Deployment source</b> to <b>Testnet fork</b> to use the existing instance. Choose <b>Fresh deployment</b> to initialize a separate copy.</p>
        <aside><b>Live reads</b>The worker checks that the code still matches, then reads missing keys from public testnet on demand. Replays can observe newer values. For a repeatable price, use the <a href="/docs/presets#oracle">captured oracle example</a>.</aside>`,
      ],
      [
        'signatures',
        'Try a wrong signer',
        `<ol class="doc-steps"><li>In <b>New environment</b> select <b>Verify actor signatures</b>. Add Alice and Bob. Use actor references because their addresses change on every run.</li><li>Mint test tokens to Alice. Set up a transfer from Alice to Bob. Select Bob as the caller and simulate an expected rejection. Read both balances again.</li><li>Switch the caller to Alice. Simulate, apply and check the balances. Use <b>Test a missing signature</b> in a negative simulation to try an unsigned transaction.</li></ol>
        <p>For a signed actor, choose <b>Additional address credentials</b> to let other private actors authorize the same invocation. For a quorum, choose <b>Use weighted signatures</b> on the environment. Set source weight 1, reviewer weight 2 and required weight 3. Clear the reviewer in <b>Envelope signatures</b> on a negative simulation, then repeat with the reviewer selected. This tests private envelope admission.</p>`,
      ],
      [
        'branches',
        'Compare two branches',
        `<p>After deployment, choose <b>Snapshots → Save snapshot</b>. Name it Funded. Apply a transfer and inspect <b>State changes → Storage writes</b>. Save a second point called Transferred.</p>
        <p>Restore Funded, advance the ledger and repeat the call. Restore Transferred to inspect the first outcome. Restore replaces subsequent steps and clears the simulation preview. You can keep four points per worker. Reset or stop discards them. Save a scenario before stopping to keep the steps.</p>`,
      ],
      [
        'remove',
        'Remove old records',
        `<p>Open a resource list and select the delete button beside a record. Review the name before confirming. Stop active workers first. If another record needs the item, remove that dependency first. Export a project backup before removing history.</p>`,
      ],
    ],
  },
  {
    group: 'Build tests',
    slug: 'scenarios',
    title: 'Write a replayable scenario',
    summary: 'Capture a manual experiment or start with an empty plan. Give each step an observable result.',
    topics: [
      [
        'start',
        'Create a plan',
        `<p>From an environment with a deployment plan, choose <b>Build scenario</b>. From an active run with calls, choose <b>Save as scenario</b>. Give the test a name that describes the expected behavior, such as <em>Only approved funds can be released</em>.</p>`,
      ],
      [
        'steps',
        'Choose what each step proves',
        `<table><thead><tr><th>Operation</th><th>Use it to</th></tr></thead><tbody>
      <tr><td>Read</td><td>Observe a return value without saving a change.</td></tr>
      <tr><td>Simulate</td><td>Preview a call or check an expected rejection.</td></tr>
      <tr><td>Apply</td><td>Simulate and save a private write for later steps.</td></tr>
      <tr><td>Assert</td><td>Compare a read with an expected value or earlier result.</td></tr></tbody></table>
      <p>For Statebox, add an <b>Apply</b> step for <code>set(17)</code>. Follow it with an <b>Assert</b> step for <code>get()</code> equal to <code>17</code>. Save the steps, then save the scenario.</p>`,
      ],
      [
        'negative',
        'Check a rejected call',
        `<p>In the interactive Playground, check <b>Expect a contract rejection</b> before simulating. Use <b>Save as scenario</b> to capture the expected rejection. In the step editor choose a simulation, set <b>Expected outcome</b> to rejection and specify the contract error code when known. Assert the original balance immediately afterwards. This catches both an unexpected success and an incorrect balance. A connection failure cannot satisfy a rejection test.</p>`,
      ],
      [
        'multiple',
        'Connect multiple contracts',
        `<p>Give each deployment a unique alias. Put dependencies first. In Add + Sum, deploy Add before Sum, pass the <b>Contract · Add</b> reference into <code>sum</code> and enter the vector <code>[1, -2, 3]</code>. The expected result is <b>2</b>.</p>`,
      ],
      [
        'cli',
        'Run a scenario in CI',
        `<p>Save a revision, then choose <b>Export scenario JSON</b>. This downloads one test with its actor and environment snapshot and the required WASM files. Run these commands from the SoroBox checkout, replacing <code>test.sorobox.json</code> with the downloaded filename.</p>
        <pre>npm run build
npm run sorobox -- run test.sorobox.json --check</pre>
        <p>The check needs the Stellar CLI. It verifies contract digests and validates the saved plan without Docker. For an actual replay, complete <a href="/docs/installation#worker">worker setup</a> and run the following.</p>
        <pre>node dist/cli/main.js run test.sorobox.json</pre>
        <p>The CLI writes a JSON summary to standard output and exits with a nonzero status for invalid input, a failed step or incomplete cleanup. Each run uses a temporary store. Review the steps and embedded contracts before executing a file from someone else. Use <b>Import project</b> to open it in a separate workspace.</p>`,
      ],
      [
        'replay',
        'Replay and diagnose',
        `<p>Use step-by-step replay to inspect the first unexpected result, or <b>Run all</b> to check the complete plan. Every replay starts a new worker. An edited environment does not retroactively change a saved scenario’s setup. Compare the stored deployment plan before rerunning.</p>`,
      ],
    ],
  },
  {
    group: 'Build tests',
    slug: 'presets',
    title: 'Demo contracts',
    summary: 'Explore recorded runs without Docker, or replay the editable examples in their own workspace.',
    topics: [
      [
        'fixtures',
        'Prepare the fixtures',
        `<p>After <a href="/docs/installation#worker">setup</a>, open an empty personal <a href="/sandbox/playground">Playground</a> and choose <b>Load bundled example</b>. The server verifies the local oracle and consumer files and opens an editable scenario without starting Docker. For presets with external dependencies such as the escrow token, run the following once in a second terminal.</p><pre>npm run fixtures:compatibility</pre>
      <p>Open the <a href="/demo/playground">demo Playground</a> on the private server, select a preset and choose <b>Load preset</b> to register its verified files automatically. Then review its steps, save and replay. The demo workspace has its own contracts and history.</p>`,
      ],
      [
        'collections',
        'Eight bundled collections',
        `<p><b>Integrations</b> lists eight bundled packages: Reflector, Trustless Work, Blend, Soroswap, Aquarius, DeFindex, OpenZeppelin and Stellar Asset Contracts. Select <b>Install collection</b> to register the local artifacts. Choose <b>Connect my contract</b> to add a project WASM to the setup. Under <b>Installed</b>, choose <b>Manage → Edit copy</b> to change inputs or <b>Create scenario</b> to open a private draft. For Reflector, choose a BTC/USD quote during setup or save one under <b>Observations</b>. Reinstalls preserve edits until you confirm replacement, upgrades show a diff, rollbacks are recorded and removal is blocked while referenced.</p><p>Blend, Soroswap, Aquarius, DeFindex, OpenZeppelin and Stellar Asset Contracts are <b>synthetic local fixtures</b> modelling their workflows, not upstream bytecode. Their fixture artifacts live under <code>contracts/wasm/</code> (<code>sorobox_lending.wasm</code>, <code>sorobox_pool.wasm</code>, <code>sorobox_vault.wasm</code>, <code>sorobox_asset.wasm</code>, <code>sorobox_upgradeable.wasm</code>, <code>sorobox_upgradeable_v2.wasm</code>) and drive private presets. Public testnet flows are disabled. Reflector live capture is read-only; the Trustless Work fixture stays local and its public testnet lifecycle remains disabled.</p>`,
      ],
      [
        'escrow',
        'Trustless Work Escrow',
        `<p>This local single-release model uses a test SEP-41 token. The Client locks 1,000 test USDC. An early release and a release by the wrong signer should both fail. After approval, the ReleaseSigner pays the Freelancer 975 and the Platform 25. That is a 250 basis point fee, or 2.5%.</p><p>The example models the workflow locally. It does not contact the Trustless Work service or verify wallet signatures.</p><a href="/demo/playground?preset=trustless-work-escrow">Open the escrow preset →</a>`,
      ],
      [
        'oracle',
        'Reflector Oracle',
        `<p>A local oracle replays a captured BTC/USD testnet observation from ledger <code>6147617</code>. The capture was 236 seconds old. The consumer checks a price threshold and a maximum age of 900 seconds.</p><ul><li>The fresh quote passes.</li><li>A 30% price drop fails the original threshold but passes a lower one.</li><li>The original price at 901 seconds old fails the age check.</li></ul><p>The test setter changes the quote timestamp. The ledger clock keeps running normally.</p><a href="/demo/playground?preset=reflector-oracle">Open the oracle preset →</a>`,
      ],
      [
        'other',
        'More examples',
        `<p>Try <a href="/demo/playground?preset=add-sum">Add + Sum</a> for contract references, <a href="/demo/playground?preset=token-users">Two users with a token</a> for transfers, or the <a href="/demo/playground?preset=upgrade">upgrade preset</a> for code identity. The <a href="/demo/playground?preset=soroswap-stack">Soroswap</a> and <a href="/demo/playground?preset=blend-pool">Blend</a> plans exercise multi-contract dependencies. Review each plan’s assertions before interpreting a pass.</p>`,
      ],
    ],
  },
  {
    group: 'Build tests',
    slug: 'debugging',
    title: 'Debug a call',
    summary: 'Read the evidence from one worker before retrying a call or changing a test.',
    topics: [
      [
        'results',
        'Start in Console',
        `<p>Check the deployment alias, method and actor. Expand a call to see resolved inputs, its typed return and duration. A return of <code>void</code> is normal for a method that returns nothing. If a transaction timed out, check for a receipt and read the resulting state before submitting again.</p>`,
      ],
      [
        'receipts',
        'Follow a transaction',
        `<p>Use <b>Transactions</b> for applied calls and <b>Runtime</b> for deployment receipts, ledger numbers and WASM digests. A simulation has no private write receipt. The resource estimate belongs to the simulated call and is not a final public network fee.</p><p>Authorization entries describe requested permissions. Trusted local execution cannot prove signature enforcement. Expand <b>Resources and footprint</b> for the estimated resource limits and read-only or read-write keys. A footprint identifies keys accessed, not changes to their values. Expand an event, authorization or return value to see typed JSON and <b>Raw XDR</b>, the encoded Stellar data. Only reported fields are shown. The first eight events and authorization entries are eligible for display, with size limits for large records.</p>`,
      ],
      [
        'reads',
        'Compare state changes',
        `<p>Read a balance before a transfer, apply the transfer, then read the same balance again. Keep the actor, function, deployment, code and inputs identical. <b>State changes</b> compares matching reads. The state inspector flags earlier observations after a write. Repeat the read to refresh them.</p><aside><b>Scope of the comparison</b>Open <b>Storage writes</b> to see the ledger keys changed by a private transaction, including values before and after the call. Large entries display a digest. Only keys touched by the write are included.</aside>`,
      ],
      [
        'logs',
        'Find the first failure',
        `<p>Open <b>Logs</b> to review the worker messages. In a scenario, inspect the first failed step before looking at skipped ones. Check the error domain, expected value and resolved arguments. A host or transport problem may occur before the contract is called.</p><p>For a second opinion on the machine itself, run the <a href="/docs/troubleshooting#diagnostics">Stage 1 diagnostic</a>.</p>`,
      ],
    ],
  },
  {
    group: 'Build tests',
    slug: 'projects',
    title: 'Save & share a project',
    summary: 'Move a reproducible setup between sessions or hand it to a teammate.',
    topics: [
      [
        'storage',
        'Where data lives',
        `<p>The personal workspace stays at <code>/sandbox</code>. Refresh restores your view in the same tab. Open the workspace name menu and choose <b>Copy link to this view</b> for a bookmark that restores this section and project on the same server. Links do not contain your data. Choose <b>Open project</b> to switch projects.</p><p><b>Files</b> stores independent copies in the browser for this project, hostname and port. File contents live in IndexedDB. Browser calculations and saved contract addresses also depend on site storage. Clearing site data can remove them. Select a WASM file and choose <b>Use as contract</b> to inspect it, then <b>Save artifact</b> to register a separate server copy. The Playground server saves registered WASM, private environments, scenarios and reports on disk. A live worker is temporary.</p>`,
      ],
      [
        'export',
        'Export a backup',
        `<ol class="doc-steps"><li>Save the scenario. In the private Playground, open <b>the workspace name menu → Export project</b>.</li><li>Review the project name. Include local files only if every file is safe to share. Omit run reports if the recipient does not need logs or receipts.</li><li>Download the <code>.sorobox.json</code> file. Review its contents before sharing. It is plain JSON and may include sensitive data.</li></ol>`,
      ],
      [
        'restore',
        'Restore and replay',
        `<p>Use <b>Import project</b> on the receiving server. Select a trusted file, check the inventory and choose <b>Restore as new project</b>. This preserves the current project. Opening a backup starts no worker.</p><p>Open <b>Scenarios</b> and run the saved test to rebuild the environment. Imported reports are historical evidence. New contract IDs, fees and public testnet data may differ. A backup does not capture a running ledger.</p>`,
      ],
    ],
  },
  {
    group: 'Reference',
    slug: 'reference',
    title: 'Capabilities & limits',
    summary: 'Check what a passing test establishes before you ship.',
    topics: [
      [
        'limits',
        'Current limits',
        `<table><thead><tr><th>Resource</th><th>Limit</th></tr></thead><tbody>
      <tr><td>Uploaded WASM</td><td>1 MiB per file. Private execution through Protocol 30.</td></tr>
      <tr><td>Workers</td><td>4 concurrent across projects. Idle sessions expire after 15 minutes.</td></tr>
      <tr><td>Actors</td><td>10 per environment</td></tr>
      <tr><td>Scenario</td><td>50 steps</td></tr>
      <tr><td>Project backup</td><td>32 MiB including encoded files. Up to 500 optional local files and 128 registered contracts.</td></tr>
      <tr><td>Suite file</td><td>1 MiB, up to 32 entries and 1,000 cases; exact numeric parsing.</td></tr>
      <tr><td>Debug bundle</td><td>32 MiB, up to 64 records, 16 MiB per record and 16 artifacts (1 MiB WASM each).</td></tr>
      <tr><td>Local API bodies</td><td>Suites 1 MiB; bundles, fixtures and project imports 32 MiB.</td></tr></tbody></table>`,
      ],
      [
        'coverage',
        'What to verify separately',
        `<ul>
      <li><b>Authorization.</b> Test signed source and additional addresses, two signatures or a weighted quorum. Under OpenZeppelin, choose Manage for signed wallet examples.</li>
      <li><b>Time and TTL.</b> Advance a private clock manually or in a scenario. Verify storage expiry and archival separately.</li>
      <li><b>Network state.</b> Import a deployed testnet contract and fetch its state on demand. Uncached keys may come from newer ledgers.</li>
      <li><b>Snapshots.</b> Save and restore up to four branches in a live interactive worker. Reset and replay rebuild the setup.</li>
      <li><b>Portability.</b> Export a project for the full workspace or <a href="/docs/scenarios#cli">run one scenario from JSON</a>.</li></ul>`,
      ],
      [
        'gates',
        'Open capability gates',
        `<ul>
      <li><b>01c Fibonacci:</b> the normal host budget is still exceeded; default limits were not raised.</li>
      <li><b>07d/07e wallet and multisig:</b> the patched worker exercises delegated multisig and a temporary test authenticator through <code>__check_auth</code>. Run <code>npm run fixtures:compatibility</code> first. These tests use no personal passkeys.</li>
      <li><b>TTL and archival:</b> the patched worker supports private expiry, extension and restoration. Recent testnet capture can rewind up to 32 ledgers. Supply an older recording or configure an archive to go further.</li>
      <li><b>Standalone Quickstart:</b> use <b>Environments → Standalone check</b> on Linux x64 to deploy a contract without constructor arguments and simulate one call. The panel gives the exact Docker image to pull. Choose <b>Simulate and apply</b> to submit on the disposable local ledger. Saved environments and state controls use Fork.</li>
      <li><b>Public Trustless Work:</b> testnet lifecycle is disabled and requires fresh explicit approval per signing/submission plus dedicated identities and credentials.</li>
      <li><b>Desktop distribution</b> offers unsigned Linux AppImage and tar.gz builds, plus a Windows installer and ZIP. Native Windows 11 and WSL2 validation, production signing and hosted CI verification remain open. The five-minute newcomer test still needs a participant.</li></ul>`,
      ],
      [
        'checks',
        'Developer checks',
        `<p>Run these from the repository root. The build emits the JavaScript used by the backend tests.</p><pre>npm run check
npm run build
npm test
node dist/cli/main.js help</pre>
      <p>The offline pull-request workflow runs these checks with a credential-free CLI smoke; <code>npm test</code> includes the fixture and eight-collection catalog tests. Trusted Docker worker, compatibility, read-only testnet and release-signing jobs are separate and gated. Hosted CI is unverified from this checkout. See <a href="/docs/cli-workflow#ci">CLI workflow and CI</a>.</p>
      <p>Install Chromium once and run the browser suite. Private worker tests require a separate opt-in.</p><pre>npx playwright install chromium
npm run test:web</pre><pre>SOROBOX_LIVE_WORKER=1 npx playwright test tests/stage3-live.spec.ts</pre>`,
      ],
    ],
  },
  {
    group: 'Reference',
    slug: 'troubleshooting',
    title: 'Troubleshooting',
    summary: 'Use the symptom to decide what to check next.',
    topics: [
      [
        'server',
        'Playground says to start the server',
        `<p>The normal preview only supports browser tools. Start <code>npm run dev:playground</code> and use port <b>5191</b>. If the terminal reports a missing worker binary, complete <a href="/docs/installation#worker">setup</a> first.</p>`,
      ],
      [
        'timeouts',
        'getLatestLedger times out',
        `<p>When logs show <code>UND_ERR_CONNECT_TIMEOUT</code>, check Docker and access to Stellar testnet. If you set <code>SOROBOX_EGRESS_NETWORK</code>, unset it and restart to try the managed relay bridge with its smaller packet size. On Linux with a local Docker daemon, if the host has access but the relay cannot connect, stop the Playground server and retry with host-assisted reads.</p><pre>SOROBOX_RELAY_TRANSPORT=host npm run dev:playground</pre><p>For the Stage 1 dashboard use <code>dev:stage1</code> instead. Check the server terminal and worker logs if retries continue.</p>`,
      ],
      [
        'blocked',
        'Deployment or function blocked',
        `<p>Choose a compiled Soroban WASM, not Rust source. Check the protocol requirement and interface. Playground supports Protocol 30 and earlier. Rerun <code>npm run setup</code> if your worker predates this upgrade. If just one function is disabled, inspect its unsupported signature. Renaming a file cannot change its contents.</p>`,
      ],
      [
        'missing',
        'Preset reports a missing artifact',
        `<p>Check that you are in the demo workspace. Prepare the <a href="/docs/presets#fixtures">pinned fixtures</a> and retry <b>Load preset</b>. You can also upload the required files manually. A matching filename with a different digest will not satisfy the requirement.</p>`,
      ],
      [
        'cleanup',
        'A worker is still running',
        `<p>Return to the project that started the worker. Select the run and use <b>Stop &amp; clean up</b>. Closing a browser tab does not stop a worker. For abandoned sessions, use the cleanup control in <b>Settings</b> or run the following from the same checkout after building.</p><pre>npm run cleanup</pre><p>Cleanup checks resource identity and ownership. If it skips a group, check whether another SoroBox process owns it. Avoid deleting unrelated Docker resources.</p>`,
      ],
      [
        'diagnostics',
        'Run the Stage 1 diagnostic',
        `<p>After setup, run <code>npm run dev:stage1</code> and open the address printed by Vite on port 5190. Choose <b>View demos → Open Statebox tests</b>. Start a manual run with 17 and 5. After both writes, worker A should read 22 while B still reads 0. Reset A and verify it reads 0 again. Finish cleanup.</p>`,
      ],
    ],
  },
  {
    group: 'Guide',
    slug: 'reproducibility',
    title: 'Reproduce offline and debug branches',
    summary: 'Capture real reads, replay without upstream access, branch checkpoints and compare runs.',
    topics: [
      [
        'capture',
        'Capture a portable fixture',
        `<p>Run a scenario with capture enabled in the Playground, then choose <b>Save offline fixture</b> in the run inspector, or use <code>sorobox capture scenario.json --out fixture.json</code>. The fixture records validated upstream reads, artifacts, setup, scenario, explicit absent keys, TTL metadata, ledger range and provenance. Mixed-ledger captures expose their range and are not claimed as a coherent point in time.</p>`,
      ],
      [
        'offline',
        'Replay offline without upstream access',
        `<p>Choose <b>Step through</b> on a saved fixture to pause between calls. Save a checkpoint to resume in a fresh worker from Snapshots. A frozen checkpoint includes its source and cannot contact testnet. Signed restores require new temporary identities.</p><p>Use <b>Import fixture JSON</b> in Integrations and find saved captures under <b>Offline fixtures</b>, or run <code>sorobox run fixture.json --offline</code>. A fresh private worker starts with an in-process read relay only; uncaptured dependencies fail closed with <code>OFFLINE_MISS</code>, the affected key and recapture instructions. Signed fixtures require explicit rebind confirmation and are marked as separately identified rebound runs.</p><p>Try the working example: <code>fixtures/examples/add-sum.fixture.json</code>.</p>`,
      ],
      [
        'checkpoints',
        'Durable checkpoints and branches',
        `<p><b>Durable checkpoints</b> saves complete worker state in SQLite at a stable step boundary. <b>Branch / restore into fresh worker</b> validates and imports the checkpoint into a fresh worker before switching; the parent run stays intact. Checkpoints show fork point, ledger clock, size, schema, protocol and whether uncached reads can still reach a live source.</p>`,
      ],
      [
        'overrides',
        'Private state overrides',
        `<p>Interactive sessions expose <b>State overrides</b> for contract storage (set or delete with ScVal XDR), native XLM actor balances and SEP-41 token balances via the verified balance/mint/burn adapter. Every edit requires Preview and Apply, validates scope and bounds on the server, saves a durable restore point first and is labeled local-only. Never infer a universal token storage key.</p>`,
      ],
      [
        'compare',
        'Compare baseline and branch',
        `<p>From a finished run choose <b>Inspect in Inspector</b> to investigate a step, or <b>Open in Comparisons</b> to use the run as the candidate. Choose a baseline and select <b>Compare reports</b>. From the CLI, run <code>sorobox compare baseline.json branch.json</code>. Differences are matched by stable step binding and include inputs, actor, clock, contract digest, outputs, assertions, state and resource deltas. Fees and CPU/memory are labeled simulation estimates; applied changes come from receipts. Trace availability is shown honestly when the host supplies events only.</p>`,
      ],
      [
        'limits',
        'Known reproducibility and platform limits',
        `<p>The private worker enforces entry lifetimes and supports manual restoration. The worker does not debit network rent or automatically restore archived entries. Older heights need a recording or a pinned provider. Weighted signer policies run inside the private worker. Wallet examples cover the two pinned contracts. 01c Fibonacci exceeds the normal host budget and standalone Quickstart is unqualified. Public Trustless Work signing/submission stays disabled pending fresh explicit approval and dedicated identities/credentials. Desktop scheduled backups validate digests and SQLite integrity and restore to a new profile by default. The Linux AppImage and archive passed local checks. Windows packages need native Windows 11 and WSL2 testing. Production signing and hosted CI verification are pending. See <a href="/docs/migration-recovery">Migration &amp; recovery</a> and the <a href="/docs/reference#gates">capability gates</a>.</p>`,
      ],
    ],
  },
  {
    group: 'Guide',
    slug: 'cli-workflow',
    title: 'CLI, suites and debug bundles',
    summary: 'Pin reviewed inputs in a manifest, run suites from the terminal, apply regression policy and share redacted offline bundles.',
    topics: [
      [
        'failed-tx',
        'Failed TX → Proven Fix',
        `<p>Open <a href="/sandbox?flow=failed-tx">the walkthrough</a> to inspect the failed testnet deposit_min call, compare both WASMs and download a regression. Choose <b>Open regression file</b> to view a download in your browser. Inspector and Comparisons show the evidence in this file separately from saved project runs.</p><p>With <a href="/docs/installation#compose">a local worker</a>, choose <b>Replay on private worker</b> to verify a trusted export or <b>Paste a failed testnet TX</b> to try your own fix. Then use <b>Pin as version</b> to register the candidate in Contracts and compare its ABI.</p>
        <p>Use one Soroban invocation that trapped or exceeded its resource limit. SoroBox captures the reads of both versions and uses the previous ledger when recent history supports it. Otherwise it uses state at reproduction time. Both calls use private authorization. Inspect the changed entries before accepting a fix.</p>
        <pre>node dist/cli/main.js fixture inspect regression.sorobox.json
node dist/cli/main.js run regression.sorobox.json --offline</pre>
        <p>Inspection checks recorded evidence. Replay executes both versions without public reads. A mismatch exits nonzero. No wallet or public submission is involved.</p>`,
      ],
      [
        'manifest',
        'Initialize and pin a manifest',
        `<p>Build the CLI once with <code>npm run build</code>, then run commands with <code>node dist/cli/main.js</code> or <code>npm run sorobox --</code>. <code>sorobox init [--root &lt;dir&gt;] [--name &lt;name&gt;]</code> creates <code>sorobox.json</code> and never overwrites an existing manifest.</p><p><code>sorobox-manifest</code> v1 pins contracts (optional crate, version labels, artifact path + SHA-256), scenarios, suites and fixtures using repository-relative forward-slash paths and digests. <code>backend.offline</code> defaults to true. The policy block controls new failures, changed assertions/outputs/storage/auth and fee/CPU/memory budgets with explicit units. Absolute paths, traversal, generated/local locations, oversized input and secret seeds are rejected.</p><pre>node dist/cli/main.js init --root . --name deposit-checks
node dist/cli/main.js test --suite deposits --format text</pre>
        <p>See the manifest example and policy rules in <code>docs/cli-workflow.md</code>.</p>`,
      ],
      [
        'tests',
        'Run suites and apply policy',
        `<p>On the hosted site, open <a href="/sandbox/suites">Test suites</a> to review the five deposit cases and their expected balances. For a first local run choose <b>Test suites → Open offline example</b>. This creates a separate project with five recorded deposit cases. Keep <b>Offline replay</b> selected and press <b>Run all</b>. Docker and the private worker are required.</p>
        <p>For your own contract, save a scenario and click <b>Use in test suite</b> in its editor. The suite pins that revision and starts with the saved inputs. To test a range, select an integer argument under <b>Vary an integer input</b> before creating the suite, then choose <b>Add boundary rows</b>.</p>
        <p>In <b>Test suites</b>, choose <b>Capture testnet reads</b> for the first run. Switch to <b>Offline replay</b> to run those cases again from saved reads. If a case has no matching capture, SoroBox stops before starting a worker. Use <b>Test a build</b> to try another registered WASM without editing your saved project. An offline candidate uses the original baseline reads. SoroBox can initialize the local replacement code key as absent. Any other uncaptured read stops execution.</p>
        <p>From the candidate job, select <b>Review candidate</b> and choose a passing offline baseline from the same revision and captures. <b>Check release</b> compares every case. Open the failing step in <b>Inspector</b> to review host calls or the available ordered events.</p>
        <p><b>Case isolation</b> saves a new revision. Choose <b>Fresh</b> for capture, offline replay and relay faults. On live jobs, <b>Checkpoint</b> shares the post-deployment state across cases in one suite entry. Every case runs its own setup, body and teardown. Uncached reads can reach testnet.</p>
        <p>Choose <b>Compare suite reports</b> to check two JSON files locally. Missing cases, different callers or changed functions prevent a passing comparison. For the CLI, pin each downloaded capture in the manifest or explicitly allow testnet reads with <code>backend.offline</code> set to false.</p>
        <p><code>sorobox test [--offline] [--suite &lt;id|path&gt;] [--case &lt;key&gt;] [--baseline report.json] [--format text|json|junit] [--out file]</code> resolves every pin before execution, runs each case in a fresh private state and emits a <code>sorobox-report</code> v1. With <code>--baseline</code> it evaluates the manifest policy: new failures, changed assertions/outputs, unexpected storage or auth changes, missing/incomparable evidence and budget regressions.</p><p>Budgets use exact units: <code>fee</code> in <code>stroops</code>, <code>cpuInsns</code> in <code>instructions</code> and <code>memBytes</code> in <code>bytes</code>, with an absolute integer delta and/or percent limit. Equality is allowed; a missing metric or percent-only zero baseline is unevaluable, not zero. Fees and resources are simulation estimates.</p><pre>node dist/cli/main.js test --suite deposits --case deposit/one --format json --out one.json
node dist/cli/main.js test --suite deposits --baseline baseline.json --format junit --out current.xml
node dist/cli/main.js report one.json --format junit --out one.xml</pre>
        <p>Exit codes: <code>0</code> success (including report conversion, which retains the input verdict), <code>1</code> assertion/case/policy failure, <code>2</code> invalid config/manifest/args/untrusted workspace, <code>3</code> missing capability/infrastructure/inconclusive evidence, <code>130</code> interruption. Older commands keep their own behavior.</p>`,
      ],
      [
        'versions',
        'Compare reports or contract versions',
        `<p>In <b>Contracts</b>, pin two versions, open <b>Compare interfaces and behavior</b> and select a saved scenario. <b>Run A/B replay</b> captures version A and runs both versions offline with the same reads, actor identities, deployment salts and starting clock. Check the first divergence and open both reports. Scenarios with relay faults require live runs and block a controlled verdict.</p>
        <p><code>sorobox compare baseline.json candidate.json</code> preserves the two-report comparison. Version comparison runs the same suite against two pinned labels from clean states:</p><pre>node dist/cli/main.js compare --contract deposit --versions v1 --versions v2 --suite deposits --alias vault</pre>
        <p>The repeatable <code>--versions</code> flag takes one label per occurrence (<code>--versions v1 --versions v2</code>); two space-separated labels (<code>--versions v1 v2</code>) are also accepted. Pass <code>--alias</code> when the scenario has multiple deployments and the target is not unique. A/B runs may change the contract digest at the same deployment alias. The policy still checks new failures, outputs, storage/auth changes and budgets. Reports include comparison metadata and the policy verdict.</p>`,
      ],
      [
        'build',
        'Build trusted Rust contracts',
        `<p><code>sorobox build --contract &lt;name&gt; [--approve &lt;digest&gt;] [--register] [--json] [--data &lt;dir&gt;] [--target-dir &lt;dir&gt;] [--out &lt;file&gt;] [--cargo &lt;bin&gt;]</code> discovers the Cargo workspace and prints the reviewed configuration digest and files before anything runs. Build scripts and procedural macros execute local code, so approve only a reviewed workspace.</p><p>After approval it builds with a fixed argument vector in an isolated target, reports bounded diagnostics and parses failures. <code>--register</code> records a local version only when verified bytes changed and never edits the manifest or moves <code>current</code>/<code>baseline</code> pointers. A manifest, lockfile or toolchain change invalidates approval (<code>CONFIGURATION_CHANGED</code>, exit 2). The desktop app exposes the same trust model through folder grants and build/watch IPC.</p>`,
      ],
      [
        'bundles',
        'Share and replay offline debug bundles',
        `<p><code>sorobox bundle export --run &lt;run-or-report.json&gt; --project &lt;project.sorobox.json&gt; --out &lt;bundle.json&gt;</code> creates a bounded <code>sorobox-debug</code> v1 bundle. Add <code>--fixture &lt;fixture.json&gt;</code> for a replayable bundle; without a fixture the default is <code>evidence-only</code>, and signed or materially redacted records use <code>derived</code>. Offline replay requires the exact fixture pinned by the report. To run an uncaptured copy, branch it and explicitly start a fresh private run. <code>--mode</code>, <code>--name</code> and <code>--case</code> refine the export.</p><pre>node dist/cli/main.js bundle preview failure.bundle.json --format text
node dist/cli/main.js bundle replay failure.bundle.json --data .sorobox/debug-data
node dist/cli/main.js bundle replay failure.bundle.json --rebind-signers</pre>
        <p>Preview validates the canonical manifest hash and every record digest and lists redactions, omissions and compatibility; <code>executesOnImport</code> is always false. Replay imports a copy, denies upstream reads and matches the recorded failure location, layer, code and state predicates. Signed bundles require <code>--rebind-signers</code> and are labelled derived; evidence-only bundles cannot execute (exit 3). A digest detects corruption, not sender identity, so replay only trusted bundles. The same workflow lives in <b>Inspector → Share failure</b>.</p>`,
      ],
      [
        'ci',
        'CI and safety boundaries',
        `<p>The pull-request workflow runs <code>npm ci</code>, <code>npm run check</code>, <code>npm run build</code>, <code>npm test</code> (including fixture/collection catalog, manifest/policy/report, suite, debug-bundle, migration and CLI tests), a credential-free CLI smoke (<code>help</code>, <code>init</code>, <code>fixture inspect</code>, <code>history validate</code>) and public browser tests. Offline replay smokes run separately. Sanitized failure artifacts are collected.</p><p>Trusted Docker worker, full compatibility, read-only Reflector testnet and release-signing jobs are gated to <code>main</code> pushes or manual dispatch; release signing uses a protected environment and never publishes or tags. Permissions are <code>contents: read</code>, existing action pins are preserved and no CI job performs a public mutation. The hosted GitHub Actions run has not been verified from this checkout. Keep secrets out of manifests, reports, bundles and artifacts; public Trustless Work signing/submission remains disabled pending fresh approval and dedicated credentials.</p>`,
      ],
    ],
  },
  {
    group: 'Guide',
    slug: 'migration-recovery',
    title: 'Migration, backups and recovery',
    summary: 'Understand format compatibility, SQLite migrations, scheduled desktop backups and safe restore paths.',
    topics: [
      [
        'compatibility',
        'Formats and migrations',
        `<p>Project files (<code>sorobox</code>) and fixtures (<code>sorobox-fixture</code>) remain at version 1; reports, suites, manifests, collections, debug bundles and backups are also versioned and reject future unsupported versions. <code>fixtures/golden/</code> keeps a version 1 project and legacy report readable. A legacy scenario file passed to the fixture parser fails with <code>LEGACY_SCENARIO_NOT_FIXTURE</code>; use project export/import for scenarios.</p><p><code>sessions.sqlite</code> migrates transactionally from schema v1 to v6, adding durable checkpoints/fixtures (v2), collections (v3), observations (v4), contract versions/suites/jobs/collection history/debug bundles (v5) and immutable scenario revisions (v6). Before upgrading an older v1–v5 database, SoroBox writes a <code>VACUUM INTO</code> copy named <code>sessions.sqlite.pre-v&lt;N&gt;.bak</code>. Existing rows are preserved; a future schema version is refused rather than changed. <code>playground.sqlite</code> tracks artifact catalog migrations in <code>schema_migrations</code> and re-inspects stale/damaged cached interfaces from verified bytes.</p>`,
      ],
      [
        'browser',
        'Project export and browser records',
        `<p><b>Export project</b> packages verified contracts, environments, scenarios, optional reports, fixtures, collections, contract/version registry and suites plus browser workspace records and optional Files copies, up to 32 MiB. It excludes live workers, credentials, grants and durable checkpoints. <b>Import project</b> validates digests, quotas and secret-seed patterns, stages under a temporary directory and publishes a new project only after success; the current project stays untouched and no worker starts.</p><p>Browser records are separate from server data and desktop workspace backups: <code>localStorage</code> keys use <code>sorobox.local.v1.</code> (project records add <code>project.&lt;id&gt;.</code>) and <b>Files</b> live in IndexedDB <code>sorobox.files</code>. They are scoped to the browser profile and origin, including port; the desktop app uses its own partition. Switching between <code>localhost</code> and <code>127.0.0.1</code>, clearing site data or using private browsing can make them appear empty. Export the project to move browser Files/local calculations.</p>`,
      ],
      [
        'backups',
        'CLI workspace backups',
        `<p><code>sorobox backup create --data &lt;workspace&gt; --out &lt;dir&gt; [--keep N]</code> copies persistent files and SQLite databases with <code>VACUUM INTO</code> after integrity checks. <code>list</code>, <code>validate</code> and <code>restore &lt;backup-dir&gt; --target &lt;dir&gt; [--replace]</code> inspect, verify and restore copies. Backups exclude temporary <code>runs/</code>, profile locks and SQLite sidecars, reject symlinks/unsafe paths and enforce size/count limits. Retention only prunes verified copies with exact manifest contents; corrupt, foreign or extra-file folders stay for manual recovery.</p><pre>node dist/cli/main.js backup create --data artifacts/playground --out artifacts/backups
node dist/cli/main.js backup validate artifacts/backups/&lt;backup-dir&gt;
node dist/cli/main.js backup restore artifacts/backups/&lt;backup-dir&gt; --target artifacts/restored</pre>
        <p>Restore validates every digest, size and SQLite integrity check before mutation. A non-empty target requires explicit <code>--replace</code>; replacement stages atomically, moves the old copy aside and removes it only after success. Keep backups private: they can contain project data and test identities.</p>`,
      ],
      [
        'desktop',
        'Desktop scheduled backups and restore',
        `<p>The desktop backend runs <code>/api/desktop/backups*</code> and schedules a backup every 6 hours plus at startup when the workspace has data and the newest backup is missing or older than 24 hours. It retains 7 copies in the sibling directory <code>&lt;dataDir&gt;-backups</code> (override with <code>SOROBOX_DESKTOP_BACKUPS</code>). Coverage includes projects, SQLite databases (with durable checkpoints), fixtures, suites, collections and pinned artifacts; temporary runs, locks, sidecars and browser Files/local calculations are excluded. Export the project for browser Files.</p><p>Restore from Settings validates every digest and SQLite integrity first, then writes to a <b>new</b> sibling profile <code>&lt;dataDir&gt;-restored-&lt;timestamp&gt;</code> and leaves the active profile untouched. Close the app and launch with <code>SOROBOX_DESKTOP_DATA=&lt;new-profile&gt;</code> to use it. Replacing an existing profile requires <code>sorobox backup restore &lt;backup-dir&gt; --target &lt;profile&gt; --replace</code> from the CLI with SoroBox closed; the profile lock enforces one writer on a data directory.</p>`,
      ],
      [
        'recovery',
        'Recovery playbooks and limits',
        `<p>Back up your project before upgrading. On builds with a trusted publisher key, choose <b>Settings → Verify local update</b> and select the signed JSON beside the package. Confirm the version and publisher in the desktop dialog. The unsigned beta requires manual downloads.</p><p>Linux archive installations retain the previous build for <code>rollback.sh</code>. An in-place AppImage update saves the old executable with a <code>.previous</code> suffix. Application rollback leaves database versions unchanged. Restore a verified backup into a new profile if required. Keep damaged files for diagnosis and never edit <code>PRAGMA user_version</code>.</p><p>Private workers enforce TTL and support explicit restoration, wallet callbacks and weighted signatures. The Fibonacci example still exceeds the default budget. Public escrow signing is disabled. Archive entries require independent provider verification.</p>`,
      ],
    ],
  },
];
