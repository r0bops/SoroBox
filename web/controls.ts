import { demo, record, sandbox, saveDemo, worker } from './demo';
import { all, app, bind, form, labels, layer, notify, openPanel, option, review, values } from './ui';
import {
  actor,
  activity,
  capture,
  requireRuntime,
  runtime,
  selectEnvironment,
  showEvent,
  signer,
  type Go,
} from './workflows';

export const variables: Record<string, [string, string]> = {
  thresholdBps: ['u32', '9000'],
  maxAgeSeconds: ['u64', '7200'],
  baselinePrice: ['i128', '4770010087415660149'],
  decimals: ['u32', '14'],
  escrowAmount: ['i128', '100.0000000 USDC'],
  engagementId: ['string', 'mockup-engagement-001'],
};

export function validateVariable(name: string, input: string) {
  if (name === 'engagementId') return;
  if (name === 'escrowAmount') {
    if (!/^\d{1,20}(\.\d{1,7})?( USDC)?$/.test(input) || parseFloat(input) <= 0)
      return 'Enter a positive USDC amount with up to seven decimal places.';
    return;
  }
  const max: Record<string, bigint> = {
    thresholdBps: 10000n,
    maxAgeSeconds: 2n ** 64n - 1n,
    decimals: 38n,
    baselinePrice: 2n ** 127n - 1n,
  };
  if (!/^\d+$/.test(input) || BigInt(input) > max[name])
    return 'Enter an integer between 0 and ' + max[name] + '.';
}
export function editVariable(name: string, go: Go) {
  const [type, original] = variables[name];
  form('Edit variable', { [name + ' · ' + type]: demo.variables[name] ?? original }, ([value]) => {
    const error = validateVariable(name, value);
    if (error) return error;
    demo.variables[name] = name === 'escrowAmount' && !value.endsWith(' USDC') ? value + ' USDC' : value;
    saveDemo();
    go(24);
    notify('Saved as a mock input. Recorded runs stay unchanged.');
  });
}

export function wireControls(route: number, content: HTMLElement, go: Go) {
  const find = (text: string, root: ParentNode = content) =>
    labels(text, root).filter((n) => !n.closest('[data-layer="Document tabs"]'));
  const replace = (text: string, next: string, root: ParentNode = content) => {
    for (const el of find(text, root)) el.textContent = next;
  };
  const on = (name: string, handler: () => void) => find(name).forEach((n) => bind(n, handler));
  const active = demo.workers[demo.selected];
  const desktop = app.classList.contains('desktop');
  if ([16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26].includes(route)) {
    const header = desktop ? app.firstElementChild!.children[1].firstElementChild : layer('Destination');
    for (const part of [header, layer('Status bar')]) if (part) replace('Private sandbox A', sandbox(), part);
    replace('worker-a-20261213', worker());
    if (!active.running) {
      replace('6233960', 'Unavailable');
      replace('20:24:15 → 20:29:15 UTC', 'Stopped');
      replace('20:24:15 UTC', 'Unavailable');
      replace('20:29:15 UTC', 'Unavailable');
    }
    if ([17, 18, 19, 20, 22, 23].includes(route)) {
      for (const el of all('span', content)) {
        el.textContent = el.textContent
          .replace('Private sandbox A', sandbox())
          .replace('worker-a-20261213', worker());
      }
    }
    if (route === 22 || route === 23) {
      const tab = layer('Current document');
      if (tab) replace('Private sandbox A', sandbox(), tab);
    }
  }
  if (route === 21 || route === 26) {
    const running = find('Running'),
      stopped = find('Stopped');
    if (!demo.workers.A.running) for (const el of running) el.textContent = 'Stopped';
    if (demo.workers.B.running) for (const el of stopped) el.textContent = 'Running';
    if (!desktop) {
      const inspector = content.lastElementChild!.lastElementChild!;
      replace('Private sandbox A', sandbox(), inspector);
      if (route === 26)
        for (const el of [...running, ...stopped]) el.textContent = active.running ? 'Running' : 'Stopped';
    }
    for (const id of ['A', 'B'] as const) {
      const choose = () => {
        demo.selected = id;
        saveDemo();
        go(22);
      };
      bind(layer('Environment ' + (id === 'A' ? 1 : 2)), choose);
      bind(find('View details →')[id === 'A' ? 0 : 1], choose);
      if (desktop) on(sandbox(id), choose);
    }
  }
  if ([21, 22].includes(route) && !active.running) {
    replace('Stop runtime', 'Start runtime');
    on('Start runtime', () => runtime(go, 'Start'));
    replace('Reset environment', 'Select environment');
    on('Select environment', () => selectEnvironment(go));
    if (route === 22) replace('Running', 'Stopped');
  }
  if (route === 23 && demo.cleaned) {
    replace('Failed', 'Complete');
    replace('Paused', 'Ready');
    replace(
      'The previous worker did not stop. Retry cleanup before provisioning another runtime.',
      'Cleanup finished. The replacement worker can start.',
    );
  }

  if (demo.signer && [15, 21, 24, 25, 26, 27].includes(route)) {
    for (const [before, after] of Object.entries({
      'Release signer missing. Choose a wallet or a server-side signer for releaseSigner.':
        'All six roles have mock signers. Review the release before submission.',
      '5 of 6 ready': '6 of 6 ready',
      'Blocked · Needs setup': 'Ready',
      'Needs setup': 'Ready',
      'Signer missing': 'Ready',
      'Signer required': 'Mock signer ready',
      'Configure signer': 'Manage signer',
      'The releaseSigner role needs a signer. Configure a server-side reference or connect a wallet to continue.':
        'The releaseSigner role uses ' + demo.signer + '. No wallet connection is active.',
      'Configure the release signer to enable submission.': 'All six demo roles are ready.',
    }))
      replace(before, after, app);
    on('Manage signer', () => signer(go));
  }
  if (route === 15) {
    replace(
      'Submit to testnet sends a real signed transaction. Verify the environment and signer before submitting. Keep the returned hash for lookup and confirmation.',
      'Mock testnet submission. Review the signer and amount, then follow the pending request to a final outcome.',
    );
    if (demo.variables.escrowAmount) replace('100.0000000 USDC', demo.variables.escrowAmount);
  }
  if (route === 24 || route === 15) {
    for (const [i, role] of [
      'sandboxOperator',
      'deployer',
      'funder',
      'provider',
      'approver',
      'releaseSigner',
      'recipient',
    ].entries()) {
      const label = find(role)[0];
      if (!label) continue;
      const row = layer(route === 24 ? 'Actor ' + (i + 1) : 'Role ' + i);
      const address =
        (row ? values(row) : values(label.parentElement!.parentElement!)).find((s) => /^G.*…/.test(s)) ??
        'Demo account';
      bind(row ?? label, () => actor(go, role, address));
    }
  }
  if (route === 24) {
    for (const [i, [name, [type, initial]]] of Object.entries(variables).entries()) {
      const edit = () => editVariable(name, go);
      const row = layer('Variable ' + (i + 1));
      if (row) bind(row, edit);
      on(name, edit);
      const current = demo.variables[name] ?? initial;
      if (row) replace(initial, current, row);
      else replace(type + ' ' + initial, type + ' ' + current);
      if (name === 'thresholdBps') {
        replace(initial, current);
        on(current, edit);
        replace(
          'A value of 9000 requires at least 90% of the baseline price.',
          'A value of ' +
            current +
            ' requires at least ' +
            Number(current) / 100 +
            '% of the baseline price.',
        );
      }
    }
    on('Price conditions', () => go(6));
  }
  if (route === 28) {
    if (demo.capture) replace('Capture observation', 'Capture again');
    if (demo.reflectorInstalled) replace('Installed', 'Installed · Mock');
    on('Capture price', () => capture(go));
    on('Seed local oracle', () => go(3));
    on('Check eligibility', () => go(4));
    on('Versions', () =>
      review('Reflector versions', 'Installed package and supported targets.', {
        Version: '0.1.0',
        Fixture: 'Protocol 25',
        Source: 'Protocol 30',
      }),
    );
    on('Prerequisites', () => go(29));
    on('Operations', () => go(6));
  }
  if (route === 25) {
    on('Connections', () => go(27));
    on('Workers', () => go(21));
    on('About', () => go(35));
    on('Trustless Work · Signer', () => signer(go));
  }
  if (route === 22) {
    on('Activity', () => activity(go));
    for (const name of ['Capabilities', 'Routing & containment']) {
      const nodes = find(name);
      if (nodes.length > 1) bind(nodes[0], () => nodes[1].scrollIntoView({ block: 'center' }));
    }
  }
  if (route === 14 || route === 10) {
    const diagnostic = () =>
      review(
        'Raw diagnostic',
        route === 14
          ? 'Expected failure matched. State is unchanged.'
          : 'Step 07 failed. Steps 08–11 were skipped.',
        {
          Operation: route === 14 ? 'escrow.release' : 'oracle.put',
          Phase: route === 14 ? 'simulation' : 'apply',
          Error: route === 14 ? 'ContractError(4)' : 'ContractError(7)',
          Assertion: route === 14 ? 'Passed' : 'Skipped',
        },
        'Sample evidence',
      );
    on('Raw diagnostic', diagnostic);
    on('Show raw diagnostic ↓', diagnostic);
  }
  if (route === 17 || route === 18 || route === 6) {
    on('sandboxOperator', () => actor(go, 'sandboxOperator', 'GBVIM3…VZUE'));
    on('$deployOracle.contractId', () => go(28));
    on('$deployConsumer.contractId', () => go(17));
    on('consumer.eligible', () => go(17));
    on('contract.apply / eligible', () => go(17));
    on('Assertions 1', () => go(8));
    on('return equals bool true', () => go(8));
    for (const n of all('span', content).filter((n) =>
      /^(statebox ·|consumer ·|Private sandbox A \/ statebox)/.test(n.textContent),
    ))
      bind(n.parentElement, () => selectEnvironment(go));
  }
  if (route === 17) {
    const threshold = find('2000000')[0],
      age = find('7200').at(-1)!;
    const configure = () =>
      form(
        'Consumer inputs',
        { 'Threshold · i128': threshold.textContent, 'Max age · u64': age.textContent },
        ([price, seconds]) => {
          if (
            !/^\d+$/.test(price) ||
            BigInt(price) >= 2n ** 127n ||
            validateVariable('maxAgeSeconds', seconds)
          )
            return 'Use non-negative integers within the declared types.';
          threshold.textContent = price;
          age.textContent = seconds;
        },
      );
    for (const node of [threshold, age]) bind(node.parentElement, configure);
    on('eligible', configure);
    on('last_checked()', () =>
      review('last_checked()', 'Read-only sample.', { Return: '1796761736', Type: 'u64' }),
    );
    for (const mode of ['Simulate', 'Apply'])
      bind(layer(mode), () => {
        if (!requireRuntime(go)) return;
        const eligible = 1750000n >= BigInt(threshold.textContent) && 236n <= BigInt(age.textContent);
        const event = record('consumer.eligible · ' + mode, {
          Mode: mode,
          'Price · i128': '1750000',
          Threshold: threshold.textContent,
          'Max age': age.textContent + ' s',
          'Quote age': '236 s',
          Return: 'bool ' + eligible,
          State: mode === 'Apply' ? 'Mock write' : 'Unchanged',
        });
        showEvent(event, go);
      });
  }
  if ([2, 3, 4, 5].includes(route)) {
    const step = layer('Select step ' + [0, 0, 1, 2, 4, 5][route]);
    if (step)
      for (const el of all('i[data-icon="chevron-down"]', step)) {
        if (!el.closest('[role="button"]'))
          bind(el.parentElement, () => {
            openPanel('Step configuration', 'Edit a local copy to keep the recorded run intact.');
            option('Add operation', () => go(33));
            option('Adjust price shock', () => go(1));
            option('Edit variables', () => go(24));
          });
      }
  }
}
