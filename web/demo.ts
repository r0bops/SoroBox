import icons from './icons.json';
import { site } from './site';
import { app } from './ui';

const captures = [
  {
    id: 'trustless-work-escrow',
    title: 'Trustless Work Escrow',
    summary: 'Four actors test a single-release escrow model and a SEP-41 token on one private worker.',
    highlights: [
      ['Fund escrow', 'The client locks 1,000 test USDC for one milestone.'],
      [
        'Reject two releases',
        'The freelancer tries before and after client approval. Both simulations fail as expected. The early attempt leaves all 1,000 USDC locked.',
      ],
      [
        'Check the payout',
        'ReleaseSigner authorizes the payout. The freelancer gets 975 USDC, the platform gets 25 and escrow holds zero.',
      ],
    ],
    alt: 'Escrow run with two expected rejections and passing balance checks',
  },
  {
    id: 'reflector-oracle',
    title: 'Reflector Oracle',
    summary: 'A local oracle replays a captured Stellar testnet BTC/USD quote against a consumer contract.',
    highlights: [
      [
        'Seed the feed',
        'The consumer rejects an empty feed. The fresh quote from ledger 6,147,617 passes at 90% of the baseline.',
      ],
      [
        'Drop the price by 30%',
        'The consumer returns false. Lowering the threshold to 65% makes the same price pass.',
      ],
      [
        'Expire the quote',
        'Restore the original price at 901 seconds old. The 900-second freshness check returns false.',
      ],
    ],
    alt: 'Oracle run with passing assertions for fresh, shocked and stale BTC prices',
  },
];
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

document.title = 'Playground demos · SoroBox';
site(
  `
  <section class="wrap demo" id="demo" aria-labelledby="demo-title">
    <div>
      <div class="eyebrow">${icons.terminal} Demo library</div>
      <h1 id="demo-title">Playground runs</h1>
      <p>Explore recorded runs, then change inputs in a separate demo workspace. Run the contracts locally with Docker.</p>
      <div class="demo-links"><a href="/sandbox?flow=failed-tx">Failed TX → Proven Fix</a><a href="/sandbox">Explore the sandbox ↗</a></div>
      <div class="demo-controls" role="tablist" aria-label="Playground demo">
        ${captures.map(({ id, title }) => `<button role="tab" id="tab-${id}" aria-controls="demo-panel">${title}</button>`).join('')}
      </div>
      <div id="demo-panel" role="tabpanel" tabindex="0">
        <p id="demo-caption"></p>
        <ol></ol>
        <div class="demo-payout" hidden><span>Freelancer<b>975 USDC</b></span><span>Platform<b>25 USDC</b></span><span>Escrow<b>0 USDC</b></span></div>
        <a class="demo-launch" href="/demo/playground">Open demo playground ${icons['arrow-right']}</a>
      </div>
    </div>
    <a id="demo-shot" target="_blank" rel="noopener">
      <img loading="lazy" decoding="async">
      <span>View full screenshot ${icons['arrow-up-right']}</span>
    </a>
  </section>
  <section class="wrap walkthrough" id="workflow">
    <div>
      <div class="eyebrow">How it works</div>
      <h2>From WASM to a test.</h2>
      ${steps.map((step, i) => `<button aria-pressed="${i === 0}" aria-controls="example-output"><span>0${i + 1}</span>${step.name}</button>`).join('')}
      <a class="demo-launch" href="/demo/playground/stage1">Open Statebox tests ${icons['arrow-right']}</a>
    </div>
    <div class="example">
      <div>${icons['file-code']} statebox.wasm <small>Example</small></div>
      <div id="example-output" aria-live="polite"></div>
    </div>
  </section>
`,
  true,
);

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
const demos = app.querySelectorAll<HTMLButtonElement>('.demo-controls button');
const photo = app.querySelector<HTMLAnchorElement>('#demo-shot')!;
const image = photo.querySelector('img')!;
const demoPanel = app.querySelector<HTMLElement>('#demo-panel')!;
function showCapture(index: number) {
  const { id, summary, highlights, alt } = captures[index];
  demos.forEach((button, i) => {
    button.setAttribute('aria-selected', String(i === index));
    button.tabIndex = i === index ? 0 : -1;
  });
  demoPanel.setAttribute('aria-labelledby', demos[index].id);
  demoPanel.querySelector('p')!.textContent = summary;
  demoPanel.querySelector('ol')!.innerHTML = highlights
    .map(([heading, detail]) => `<li><strong>${heading}</strong>${detail}</li>`)
    .join('');
  demoPanel.querySelector('a')!.href = '/demo/playground?preset=' + id;
  demoPanel.querySelector<HTMLElement>('.demo-payout')!.hidden = index !== 0;
  image.alt = alt;
  photo.href = image.src = '/demo/' + id + '.png';
}
demos.forEach((button, index) => {
  button.onclick = () => showCapture(index);
  button.onkeydown = (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? demos.length - 1
          : (index + (event.key === 'ArrowLeft' ? -1 : 1) + demos.length) % demos.length;
    showCapture(next);
    demos[next].focus();
  };
});
showCapture(0);
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
