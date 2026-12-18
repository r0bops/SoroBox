import { appearance } from './theme';
import icons from './icons.json';
import { app } from './ui';
import stack from './sandbox-stack.svg?raw';
import './home.css';

const repo = 'https://github.com/r0bops/SoroBox';
const docs = repo + '#stage-2--smart-contract-playground';
const github = `<svg viewBox="0 0 24 24" class="github" aria-hidden="true">
  <path d="M12 1C5.9 1 1 5.9 1 12a11 11 0 0 0 7.52 10.44c.55.1.75-.24.75-.53l-.01-2.05c-3.06.67-3.71-1.3-3.71-1.3-.5-1.28-1.22-1.61-1.22-1.61-1-.68.08-.67.08-.67 1.1.08 1.68 1.14 1.68 1.14.98 1.68 2.57 1.2 3.2.92.1-.71.38-1.2.7-1.48-2.44-.28-5.01-1.22-5.01-5.44 0-1.2.43-2.18 1.13-2.95-.11-.28-.49-1.4.11-2.91 0 0 .93-.3 3.03 1.12a10.4 10.4 0 0 1 5.51 0c2.1-1.42 3.02-1.12 3.02-1.12.61 1.51.23 2.63.12 2.91.71.77 1.13 1.75 1.13 2.95 0 4.23-2.58 5.16-5.03 5.43.4.34.75 1.01.75 2.04l-.01 3.02c0 .29.2.64.76.53A11 11 0 0 0 23 12C23 5.9 18.1 1 12 1Z"/>
</svg>`;
const steps = [
  {
    name: 'Deploy a contract',
    text: 'Upload a compiled contract, choose an actor and deploy to a fresh worker.',
    output: ['Deploy statebox.wasm', 'Read get() → 0'],
  },
  {
    name: 'Preview a change',
    text: 'Simulate adding five. The function returns 5, while a second read still returns 0.',
    output: ['Simulate add(5) → 5', 'Read get() → 0'],
  },
  {
    name: 'Apply and verify',
    text: 'Review the call, confirm the private write and check the new value. Save the steps to replay later.',
    output: ['Apply add(5) → 5', 'Assert get() == 5 → passed'],
  },
];

const questions = [
  [
    'What do I need to get started?',
    `Explore the workspace in your browser. To run contracts locally, follow the <a href="${docs}">setup guide</a> to install the Stellar tools and Docker, then run <code>npm run dev:playground</code>.`,
  ],
  [
    'Which contracts can I upload?',
    'Upload a compiled Soroban WASM file up to 1 MiB targeting Protocol 25 or earlier. SoroBox reads its interface and flags unsupported types before you deploy.',
  ],
  [
    'Can a test move real funds?',
    'Private workers read public testnet data and keep writes inside the sandbox. They use trusted local authorization. Use test accounts and verify real signature requirements separately.',
  ],
  [
    'What happens when I stop a worker?',
    'The worker and its private contract state are removed. Saved contracts, environment settings, scenarios and run reports stay on your machine. Replay a scenario to rebuild its setup.',
  ],
];

app.className = 'home';
app.innerHTML = `
  <header>
    <div class="wrap home-bar">
      <a class="wordmark" href="/" aria-label="SoroBox home">SoroBox</a>
      <nav id="site-nav" aria-label="Main">
        <a href="#features">Features</a>
        <a href="#workflow">How it works</a>
        <a href="#faq">FAQ</a>
        <a href="${docs}">Docs ${icons['arrow-up-right']}</a>
      </nav>
      <div class="home-tools">
        <a class="launch" href="/sandbox">Open sandbox ${icons['arrow-up-right']}</a>
        <button class="menu-toggle" aria-controls="site-nav" aria-expanded="false" aria-label="Menu">
          <svg viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
        </button>
      </div>
    </div>
  </header>
  <section class="wrap hero">
    <div class="hero-copy">
      <div class="eyebrow"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15a9 9 0 0 1 14-10M20 9A9 9 0 0 1 6 19M1 16.5 23 4M1 21 23 8.5"/></svg>Built for Stellar</div>
      <h1>Test Soroban<br>smart contracts<br><em>in isolation.</em></h1>
      <p>Deploy WASM, simulate transactions, and replay test scenarios in a private Stellar sandbox on your machine.</p>
      <div class="hero-links">
        <a class="primary" href="/sandbox">Open sandbox ${icons['arrow-right']}</a>
        <a href="${repo}">${github} View on GitHub</a>
      </div>
    </div>
    <div class="stack-art" aria-hidden="true">${stack}</div>
  </section>
  <section class="wrap features" id="features" aria-label="Features">
    <article>${icons.box}<h2>Isolated environments</h2><p>Start a private worker with funded test accounts. Reset it for a clean run.</p></article>
    <article>${icons.terminal}<h2>Contract simulation</h2><p>Preview a call and inspect its return value and fee estimate before you apply it.</p></article>
    <article>${icons['rotate-ccw-clock']}<h2>Replayable scenarios</h2><p>Save calls and assertions as a test. Replay it step by step or in a single run.</p></article>
  </section>
  <section class="wrap walkthrough" id="workflow">
    <div>
      <div class="eyebrow">How it works</div>
      <h2>From WASM to a test.</h2>
      ${steps.map((step, i) => `<button aria-pressed="${i === 0}" aria-controls="example-output"><span>0${i + 1}</span>${step.name}</button>`).join('')}
    </div>
    <div class="example">
      <div>${icons['file-code']} statebox.wasm <small>Example</small></div>
      <div id="example-output" aria-live="polite"></div>
    </div>
  </section>
  <section class="wrap questions" id="faq">
    <h2>FAQ</h2>
    <div>${questions.map(([q, a]) => `<details><summary>${q}${icons.plus}</summary><p>${a}</p></details>`).join('')}</div>
  </section>
  <footer class="wrap"><strong>SoroBox</strong><a href="${repo}">GitHub</a><a href="${docs}">Documentation</a><a href="/sandbox">Open sandbox ${icons['arrow-up-right']}</a></footer>`;

const { logo, toggle } = appearance(false);
app.querySelector('.wordmark')!.prepend(logo);
app.querySelector('.home-tools')!.prepend(toggle);

const menu = app.querySelector<HTMLButtonElement>('.menu-toggle')!;
function setMenu(open: boolean) {
  menu.setAttribute('aria-expanded', String(open));
  app.querySelector('header')!.classList.toggle('expanded', open);
}
menu.onclick = () => setMenu(menu.getAttribute('aria-expanded') !== 'true');
app.addEventListener('click', (event) => {
  if (!menu.contains(event.target as Node)) setMenu(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    menu.focus();
  }
});
const choices = app.querySelectorAll<HTMLButtonElement>('.walkthrough button');
function showStep(index: number) {
  choices.forEach((choice, i) => choice.setAttribute('aria-pressed', String(i === index)));
  const step = steps[index];
  app.querySelector('#example-output')!.innerHTML = `<p>${step.text}</p>
    <code>${steps
      .slice(0, index + 1)
      .map((s) => s.output.map((line) => `<span>${line}</span>`).join(''))
      .join('')}</code>`;
}
choices.forEach((choice, i) => (choice.onclick = () => showStep(i)));
showStep(0);
// The home module can finish loading after the browser looks up a fragment.
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
