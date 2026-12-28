import icons from './icons.json';
import { docs, releases, site } from './site';
import stack from './sandbox-stack.svg?raw';

const questions = [
  [
    'Which failures can I reproduce?',
    'Start with a single failed Soroban invocation still available from testnet RPC. The worker uses captured state and trusted local authorization. Network admission failures, missing reads or changed state can prevent reproduction. The walkthrough shows a recorded testnet failure and a private fix.',
  ],
  [
    'What do I need to get started?',
    `Explore the workspace in your browser or download the desktop beta for Linux or Windows. Private workers need Docker and a Linux environment. On Windows, use the SoroBox (WSL2) shortcut. To run from source, follow the <a href="${docs}/installation">setup guide</a>.`,
  ],
  [
    'Which contracts can I upload?',
    'Upload a compiled Soroban WASM file up to 1 MiB targeting Protocol 30 or earlier. SoroBox reads its interface and flags unsupported types before you deploy.',
  ],
  [
    'Can a test move real funds?',
    'Private workers read public testnet data and keep writes inside the sandbox. Enable actor signatures to test source authorization with temporary keys. Verify wallet policies separately.',
  ],
  [
    'What happens when I stop a worker?',
    'The worker and its private contract state are removed. Saved contracts, environment settings, scenarios and run reports stay on your machine. Replay a scenario to rebuild its setup.',
  ],
];

site(`
  <section class="wrap hero">
    <div class="hero-copy">
      <div class="eyebrow"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15a9 9 0 0 1 14-10M20 9A9 9 0 0 1 6 19M1 16.5 23 4M1 21 23 8.5"/></svg>Stellar Hacks · Full Orbit</div>
      <h1>Turn a failed Stellar transaction into a test that <em>proves your fix works.</em></h1>
      <p>Start with one testnet Soroban call that trapped or exceeded its resource limit. Paste its hash, reproduce it privately with captured reads, compare the fixed WASM and export a CI regression test.</p>
      <div class="hero-links">
        <a class="primary" href="/sandbox?flow=failed-tx">Failed TX → Proven Fix</a>
        <a href="/sandbox">Open sandbox ${icons['arrow-right']}</a>
        <a href="${releases}">${icons.download} Download</a>
      </div>
    </div>
    <div class="stack-art" aria-hidden="true">${stack}</div>
  </section>
  <section class="wrap features" id="features" aria-label="Features">
    <article>${icons.terminal}<h2>Reproduce from a TX hash</h2><p>Load a failed Soroban call from testnet. Capture the reads that the private worker needs to reproduce it.</p></article>
    <article>${icons.box}<h2>Prove the fix with two WASMs</h2><p>Replay both builds on the same inputs. Compare the error, CPU budget, memory and storage changes.</p></article>
    <article>${icons['rotate-ccw-clock']}<h2>Export runnable CI fixtures</h2><p>Download the transaction, reads and both builds in one file. Rerun it offline and fail CI if the result changes.</p></article>
  </section>
  <section class="wrap workspace-strip" aria-label="Explore the workspace">
    <h2>From a single call to a release decision</h2>
    <div>
      <a href="/sandbox/playground">Playground</a>
      <a href="/sandbox/contracts/versions/all">Contracts &amp; versions</a>
      <a href="/sandbox/environments">Environments</a>
      <a href="/sandbox/scenarios">Scenarios</a>
      <a href="/sandbox/suites">Test suites</a>
      <a href="/sandbox/inspector">Inspector</a>
      <a href="/sandbox/comparisons">Comparisons</a>
      <a href="/sandbox/snapshots">Snapshots</a>
      <a href="/sandbox/integrations">Integrations</a>
      <a href="/demo">Explore demos ${icons['arrow-up-right']}</a>
    </div>
  </section>
  <section class="wrap questions" id="faq">
    <h2>FAQ</h2>
    <div>${questions.map(([q, a]) => `<details><summary>${q}${icons.plus}</summary><p>${a}</p></details>`).join('')}</div>
  </section>
`);

if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
