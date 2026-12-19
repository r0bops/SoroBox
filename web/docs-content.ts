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
        <p>Leave the terminal running. Open <a href="http://127.0.0.1:5191/sandbox">the local sandbox on port 5191</a>. Select <b>Playground</b> and look for <b>Upload WASM</b>. On subsequent launches, just run <code>npm run dev:playground</code>.</p>`,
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
        `<p>WASM is the compiled program. Its interface describes the functions, argument types and return values. A deployment creates an instance with its own contract address and state. Deploying the same WASM twice can give you two independent tokens.</p><p>Choose <b>Contracts → Upload WASM</b> for executable code. <b>Files</b> stores local copies. <b>Add deployed address</b> saves a public reference only. It does not fetch a live contract or copy its storage.</p>`,
      ],
      [
        'environment',
        'Environment, worker and actor',
        `<p>An environment saves a list of actors and their initial XLM balances. A worker is a running, disposable private ledger built from that setup. An actor identifies who submits a call. A role label helps people read a test. Your contract must enforce the role.</p>
      <p>Starting XLM funds the native account. A new test token still needs initialization and minting. With seven decimals, <code>10000000</code> token units represent one token.</p>`,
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
        <p>Each call has one temporary source signer. Keep wallet keys outside SoroBox. Multi-signature accounts and contract wallet credentials need separate testing.</p>`,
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
      <tr><td>Project backup</td><td>32 MiB including encoded files. Up to 500 optional local files and 128 registered contracts.</td></tr></tbody></table>`,
      ],
      [
        'coverage',
        'What to verify separately',
        `<ul>
      <li><b>Authorization.</b> Test one signed source per call. Verify multisig and wallet permissions separately.</li>
      <li><b>Time and TTL.</b> Advance a private clock manually or in a scenario. Verify storage expiry and archival separately.</li>
      <li><b>Network state.</b> Import a deployed testnet contract and fetch its state on demand. Uncached keys may come from newer ledgers.</li>
      <li><b>Snapshots.</b> Save and restore up to four branches in a live interactive worker. Reset and replay rebuild the setup.</li>
      <li><b>Portability.</b> Export a project for the full workspace or <a href="/docs/scenarios#cli">run one scenario from JSON</a>.</li></ul>`,
      ],
      [
        'checks',
        'Developer checks',
        `<p>Run these from the repository root. The build emits the JavaScript used by the backend tests.</p><pre>npm run check
npm run build
npm test</pre>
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
        `<p>When logs show <code>UND_ERR_CONNECT_TIMEOUT</code>, check Docker and access to Stellar testnet. On Linux with a local Docker daemon, if the host has access but the relay cannot connect, stop the Playground server and retry with host-assisted reads.</p><pre>SOROBOX_RELAY_TRANSPORT=host npm run dev:playground</pre><p>For the Stage 1 dashboard use <code>dev:stage1</code> instead. Check the server terminal and worker logs if retries continue.</p>`,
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
        `<p>After setup, run <code>npm run dev:stage1</code> and open <a href="http://127.0.0.1:5190/demo/playground/stage1">Statebox tests on port 5190</a>. Start a manual run with 17 and 5. After both writes, worker A should read 22 while B still reads 0. Reset A and verify it reads 0 again. Finish cleanup.</p>`,
      ],
    ],
  },
];
