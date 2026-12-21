import icons from './icons.json';
import { docs, releases, site } from './site';
import stack from './sandbox-stack.svg?raw';

const questions = [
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
      <div class="eyebrow"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15a9 9 0 0 1 14-10M20 9A9 9 0 0 1 6 19M1 16.5 23 4M1 21 23 8.5"/></svg>Built for Stellar</div>
      <h1>Test Soroban<br>smart contracts<br><em>in isolation.</em></h1>
      <p>Deploy WASM, simulate transactions, and replay test scenarios in a private Stellar sandbox on your machine.</p>
      <div class="hero-links">
        <a class="primary" href="/sandbox">Open sandbox ${icons['arrow-right']}</a>
        <a href="${releases}">${icons.download} Download</a>
      </div>
    </div>
    <div class="stack-art" aria-hidden="true">${stack}</div>
  </section>
  <section class="wrap features" id="features" aria-label="Features">
    <article>${icons.box}<h2>Isolated environments</h2><p>Start a private worker with funded test accounts. Reset it for a clean run.</p></article>
    <article>${icons.terminal}<h2>Contract simulation</h2><p>Preview a call and inspect its return value and fee estimate before you apply it.</p></article>
    <article>${icons['rotate-ccw-clock']}<h2>Replayable scenarios</h2><p>Save calls and assertions as a test. Replay it step by step or in a single run.</p></article>
  </section>
  <section class="wrap questions" id="faq">
    <h2>FAQ</h2>
    <div>${questions.map(([q, a]) => `<details><summary>${q}${icons.plus}</summary><p>${a}</p></details>`).join('')}</div>
  </section>
`);

if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
