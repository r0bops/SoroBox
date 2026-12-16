import { record, stateKey } from './demo';
import { requireRuntime, type Go } from './workflows';
import { all, bind, create, form, labels, layer, notify, openPanel, option, panel } from './ui';

import { recordResult, showResult as showLocalResult } from './results';
export { previews } from './results';

export function showResult(result: Parameters<typeof showLocalResult>[0], go: Go) {
  showLocalResult(result, go);
  if (['Oracle price shock', 'Price conditions'].includes(result.name))
    option('View sample trace', () => go(result.name === 'Oracle price shock' ? 1 : 7));
}

export function calculate(go: (id: number) => void, threshold?: number, inputs: Record<string, string> = {}) {
  const shock = threshold === undefined;
  const bps = threshold ?? 8000;
  const retained = shock ? readRetention() : 70;
  const baseline = BigInt(inputs.baselinePrice ?? '4770010087415660149');
  const ageLimit = BigInt(inputs.maxAgeSeconds ?? '7200');
  const eligible = retained * 100 >= bps && (shock || ageLimit >= 236n);
  const fresh = shock || ageLimit >= 236n;
  const price = ((0.25 * retained) / 100).toFixed(4);
  const result = {
    name: shock ? 'Oracle price shock' : 'Price conditions',
    time: new Date().toLocaleString(),
    steps: [
      'Baseline · 100% of source · eligible → ' + fresh,
      ...(!shock
        ? ['Input · ' + baseline + ' · ' + inputs.decimals + ' decimals', 'Max age · ' + ageLimit + ' s']
        : []),
      'Threshold · ' + bps + ' bps',
      'Shock · ' + retained + '% retained' + (shock ? ' · $' + price : '') + ' · eligible → ' + eligible,
      ...(shock
        ? [eligible ? 'FAIL · Expected rejection, received true' : 'PASS · Quote below $0.2000 rejected']
        : ['Stale · age over ' + ageLimit + ' s · eligible → false']),
    ],
  };
  recordResult(result);
  showResult(result, go);
}

const readRetention = () => Number(sessionStorage.getItem('sorobox.retained') ?? 70);
export function wireShock(go: (id: number) => void) {
  for (const [index, id] of [2, 3, 1, 4, 5].entries()) {
    const step = layer('Select step ' + (index + 1));
    bind(step?.firstElementChild as HTMLElement, () => go(id));
    bind(layer('Trace ' + (index + 1)), () => go(id));
  }
  bind(layer('Source price'), () => go(2));
  const track = layer('Shock slider');
  if (!track) return;
  const input = create('input');
  input.type = 'range';
  input.min = '0';
  input.max = '100';
  input.value = String(readRetention());
  input.setAttribute('aria-label', 'Price retained (%)');
  track.replaceChildren(input);
  const field = layer('Shock value')!;
  const step = layer('Select step 3')!;
  const dollars = labels('0.1750', step)[0];
  const units = labels('1750000', step)[0];
  const display = field.querySelector('span')!;
  function update() {
    const retained = Number(input.value);
    sessionStorage.setItem('sorobox.retained', input.value);
    input.style.setProperty('--retained', retained + '%');
    display.textContent = (retained === 100 ? '0' : '−' + (100 - retained)) + '%';
    dollars.textContent = (retained / 400).toFixed(4);
    units.textContent = String(retained * 25000);
    const run = layer('Run scenario')!;
    run.title = 'Calculate locally. Inspector and trace show the saved sample run.';
    const revision =
      labels('v3', layer('Scenario sequence')!)[0] || labels('v3 · edited', layer('Scenario sequence')!)[0];
    if (revision) revision.textContent = retained === 70 ? 'v3' : 'v3 · edited';
  }
  input.oninput = update;
  bind(field, () =>
    form('Price change', { 'Change (%)': String(Number(input.value) - 100) }, ([value]) => {
      const delta = Number(value);
      if (!Number.isInteger(delta) || delta < -100 || delta > 0)
        return 'Enter a whole number from −100 through 0.';
      input.value = String(delta + 100);
      update();
    }),
  );
  update();
}

export function wireStatebox(content: HTMLElement, go: Go) {
  const value = labels('42', content).at(-1) ?? labels('u64 42', content).at(-1);
  if (!value) return;
  let amount = 42n;
  let method = 'set';
  const storageKey = stateKey();
  const read = () => BigInt(sessionStorage.getItem(storageKey) || '0');
  const edit = () =>
    form('Statebox input', { 'Value · u64': String(amount) }, ([number]) => {
      if (!/^\d+$/.test(number) || BigInt(number) > 2n ** 64n - 1n)
        return 'Enter an unsigned 64-bit integer.';
      amount = BigInt(number);
      value.textContent = number;
    });
  const picker = labels('set', content).at(-1) ?? labels('set(value: u64)', content).at(-1);
  const select = (name: string) => {
    method = name;
    if (picker) picker.textContent = name;
    value.parentElement!.toggleAttribute('data-muted', name === 'get');
    if (name === 'get') notify('Local state · u64 ' + read());
    else edit();
  };
  if (picker)
    bind(picker.parentElement, () => {
      openPanel('Statebox function', 'Read, set or increment the value in this mock sandbox.');
      for (const name of ['get', 'set', 'add'])
        option(name, () => select(name), name === 'get' ? 'Read' : 'u64');
    });
  bind(value.parentElement, () => {
    if (method !== 'get') edit();
  });
  for (const name of ['get', 'set', 'add']) {
    for (const el of all('span', content).filter((e) => e.textContent.startsWith(name + '('))) {
      if (el !== picker) bind(el, () => select(name));
    }
  }
  for (const mode of ['Apply', 'Simulate']) {
    const button = labels(mode, content).at(-1);
    bind(button?.parentElement, () => {
      if (!requireRuntime(go)) return;
      const before = read();
      const after = method === 'get' ? before : method === 'add' ? before + amount : amount;
      if (after > 2n ** 64n - 1n) return notify('Overflow · unchanged');
      if (mode === 'Apply') sessionStorage.setItem(storageKey, after.toString());
      record('Statebox · ' + mode, { Function: method, Before: String(before), After: String(read()) });
      openPanel('Statebox · ' + mode, 'Browser sample only. No worker receipt.');
      panel.append(
        create(
          'code',
          method + '(' + (method === 'get' ? '' : amount) + ') → ' + (method === 'set' ? 'void' : after),
        ),
      );
      panel.append(create('p', 'State before ' + before + ' · State after ' + read()));
    });
  }
}
