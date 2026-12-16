import { historyFilters, comparePicker } from './history';
import { demo, record } from './demo';
import { wireControls, editVariable, variables, validateVariable } from './controls';
import {
  activity,
  capture,
  checkStatus,
  cleanup,
  deploy,
  deployments,
  install,
  oracle,
  runtime,
  showEvent,
  signer,
  submit,
  type Go,
} from './workflows';
import { editScenario, forkShock, newScenario, scenarios } from './scenarios';
import {
  all,
  app,
  bind,
  create,
  form,
  labels,
  layer,
  notify,
  openPanel,
  option,
  review,
  showReport,
  values,
  type Action,
} from './ui';
import { chooseFile, details, enableDrop, library } from './artifacts';
import { calculate, previews, showResult, wireShock, wireStatebox } from './experiments';

type Entry = { name: string; detail: string; target: number };
const entries = (): Entry[] => JSON.parse(localStorage.getItem('sorobox.entries') || '[]');
function saveEntry(name: string, detail: string, target: number, go: Go) {
  const other = entries().filter((item) => item.name !== name || item.target !== target);
  localStorage.setItem('sorobox.entries', JSON.stringify([{ name, detail, target }, ...other]));
  go(target);
  notify('Saved in this browser');
}

function localRow(anchor: HTMLElement | null, name: string, detail: string, action: Action) {
  if (!anchor) return;
  const row = create('div', name);
  row.className = 'local-row';
  row.append(create('small', detail));
  bind(row, action);
  anchor.before(row);
  return row;
}

function rowOf(el?: HTMLElement): HTMLElement | null {
  if (!el) return null;
  let node = el.parentElement;
  while (node && node !== app && all('span', node).length < 3) node = node.parentElement;
  return node === app ? null : node;
}

function filterRows(rows: HTMLElement[], control: HTMLElement, choices: string[]) {
  const original = control.textContent;
  bind(control, () => {
    openPanel(original);
    for (const label of [original, ...choices])
      option(label, () => {
        control.textContent = label;
        for (const row of rows)
          row.hidden = label !== original && !row.textContent.toLowerCase().includes(label.toLowerCase());
      });
  });
}

function contracts(content: HTMLElement, go: Go) {
  const rows = [
    'statebox.wasm',
    'oracle.wasm',
    'consumer.wasm',
    'Reflector exchanges oracle',
    'Trustless Work Escrow',
  ].map((name, i) => layer('Contract ' + (i + 1)) ?? rowOf(labels(name, content)[0])!);
  const destinations = [18, 28, 17, 28, 15];
  rows.forEach((row, i) => bind(row, () => (i === 1 ? oracle(go) : go(destinations[i]))));
  for (const item of library())
    localRow(rows[0], item.name, 'Local · Protocol ' + item.protocol, () =>
      details(item, undefined, () => deploy(go, item.name, item.protocol)),
    );
  const controls = all('span', content).filter((n) =>
    /^(All contracts|Artifacts|References|Public references)/.test(n.textContent),
  );
  let tab = 0;
  let query = '';
  const apply = () => {
    rows.forEach((row, i) => {
      if (row)
        row.hidden =
          (tab === 1 && i >= 3) || (tab === 2 && i < 3) || !row.textContent.toLowerCase().includes(query);
    });
    controls.forEach((el, i) => el.setAttribute('aria-pressed', String(tab === i)));
  };
  controls.forEach((el, i) =>
    bind(el, () => {
      tab = i;
      apply();
    }),
  );
  const search = labels('Search contracts or hashes…', content)[0];
  if (search) {
    const input = create('input');
    input.placeholder = search.textContent;
    input.className = 'filter';
    input.oninput = () => {
      query = input.value.toLowerCase();
      apply();
    };
    search.replaceWith(input);
  }
  const protocol = labels('All protocols', content)[0];
  if (protocol) filterRows(rows.filter(Boolean), protocol, ['25', '30']);
}

export function wirePage(route: number, content: HTMLElement, go: Go, runs: Record<string, number>) {
  const desktop = app.classList.contains('desktop');
  const select = (text: string) =>
    labels(text, content).filter((n) => !n.closest('[data-layer="Document tabs"]'));
  const action = (target: Action | number) => (typeof target === 'number' ? () => go(target) : target);
  const link = (text: string, target: Action | number) => {
    for (const node of select(text)) {
      const container = node.parentElement!;
      const single = all('span', container).length === 1;
      bind(
        single && (container.querySelector('i') || container.dataset.layer) ? container : node,
        action(target),
      );
    }
  };
  const named = (name: string, target: Action | number) => bind(layer(name), action(target));
  const contract = route === 17 ? 'consumer.wasm' : 'statebox.wasm';
  const metadata = () =>
    review('Reference metadata', 'Read-only preview from the sample testnet snapshot.', {
      Network: 'Stellar testnet',
      Contract: 'CCYOZJ…RN63',
      'WASM hash': '25fc3060…a81439',
      Ledger: '6147617',
      Protocol: '30',
    });
  const diagnostics = () =>
    review(
      'Testnet explorer',
      'This is the confirmed transaction example for run #23.',
      {
        Hash: 'a3f9…c21e',
        Network: 'Stellar testnet',
        Operation: 'Release funds',
        Status: 'Confirmed',
        Signer: 'releaseSigner',
        Recipient: 'GC46…X3KF',
      },
      'Sample transaction',
    );
  const openTemplates = () => {
    openPanel('Scenario templates');
    option('Oracle price shock', () => go(1), '5 steps');
    option('Reflector price conditions', () => go(6), '11 steps');
    option('Private state sanity', () => go(31), '8 steps');
    option('Trustless Work escrow', () => go(15), '6 steps');
  };
  const upload = () => go(16);
  enableDrop(upload);
  const cancel: Record<number, number> = {
    19: 16,
    20: 16,
    23: 22,
    29: 27,
    32: 6,
    33: desktop ? 6 : 1,
    34: 16,
  };
  const links: Record<string, number | Action> = {
    'Upload WASM': route === 19 || route === 20 ? () => chooseFile(upload) : 19,
    'Add deployed address': 34,
    Cancel: cancel[route] ?? 26,
    'New scenario': () => newScenario(go),
    Templates: openTemplates,
    'Templates 2': openTemplates,
    'Open sample scenario': desktop ? 6 : 1,
    'Open scenario': route === 18 ? 31 : 1,
    'Open contract': 18,
    'Run history': 11,
    'View all runs →': 11,
    'Manage environments →': 21,
    'View activity': () => activity(go),
    'Open runtime': 22,
    'Routing & containment →': 22,
    'Start private environment': () => runtime(go, 'Start'),
    'Stop runtime': () => runtime(go, 'Stop'),
    'Reset environment':
      route === 23 ? () => (!desktop && !demo.cleaned ? cleanup(go, true) : runtime(go, 'Reset')) : 23,
    'Manage actors →': 24,
    Variables: 24,
    'Open Reflector': 28,
    'Install Reflector': 29,
    'Install package': 29,
    'Browse packages': 29,
    Install: route === 29 ? () => install(go) : 29,
    'Configure Trustless Work': 15,
    'Configure signer': () => signer(go),
    Configure: route === 27 ? 15 : route === 15 ? () => signer(go) : 24,
    'Capture observation': () => capture(go),
    'Check status': () => checkStatus(go, true),
    'Show inputs': () =>
      review('Escrow inputs', 'Sample snapshot · Run #23', {
        Amount: '100.0000000 USDC',
        engagementId: 'mockup-engagement-001',
        Network: 'Stellar testnet',
        Signer: 'releaseSigner',
      }),
    'Run again':
      route === 31
        ? 18
        : route === 14
          ? () =>
              showEvent(
                record('Private role guard', {
                  Phase: 'Simulation',
                  Execution: 'Failed · ContractError(4)',
                  Assertion: 'Passed · Expected failure',
                  State: 'Unchanged',
                }),
                go,
              )
          : 32,
    Compare: 9,
    'Open run': 7,
    'Edit scenario': 6,
    'Review scenario': 6,
    'Price checks': 8,
    'Change threshold': 32,
    'Review inputs': 32,
    'Edit threshold and rerun →': 32,
    'Add step': route === 33 ? () => forkShock(go) : 33,
    '+ Add step': 33,
    'Add assertion': 33,
    '+ Add assertion': 33,
    'View capabilities': 22,
    'Use typed call': () => forkShock(go, 'oracle.put'),
    'Use typed contract call': () => forkShock(go, 'oracle.put'),
    'Raw XDR':
      route === 7
        ? () =>
            openPanel(
              'Raw XDR',
              'Unavailable in this sample. Only the private receipt and typed values were retained.',
            )
        : 39,
    'Remove interrupted workers': () => cleanup(go),
    'Remove interrupted SoroBox workers': () => cleanup(go),
    Licenses: () =>
      openPanel(
        'Licenses',
        'SoroBox · Apache-2.0. Geist and Geist Mono · SIL Open Font License. Lucide icons · ISC and MIT.',
      ),
    'Apply · Deploy to environment': () => deploy(go, contract, route === 20 ? 28 : 25),
    'Deploy to environment': () => deploy(go, contract, route === 20 ? 28 : 25),
    'Explorer · Demo': diagnostics,
    'View logs': () => activity(go),
    'Retry cleanup': () => cleanup(go, true),
    'Fetch metadata': metadata,
    'Choose file': () => chooseFile(upload),
    'Drop a different file or browse': () => chooseFile(upload),
    'Drop a compiled WASM here or choose a file': () => chooseFile(upload),
  };
  for (const [text, target] of Object.entries(links)) link(text, target);
  if (route === 15) {
    const button = select('Submit to testnet')[0];
    bind(button?.parentElement, () => submit(go), 'Submit to testnet');
  }
  if (route === 13) {
    const node = select('Resubmit')[0];
    if (node) {
      node.parentElement!.setAttribute('aria-disabled', 'true');
      node.parentElement!.title = 'Check the original submission before resubmitting.';
    }
  }
  for (const [name, target] of Object.entries({
    'All runs': 11,
    'Package 1': 28,
    'Package 2': 15,
    'Resume shock': 1,
    'Resume consumer': 17,
    'Resume conditions': 6,
    'Price shock template': 1,
    'Conditions template': 6,
    'Setup escrow': 15,
    'Environment 1': 22,
    'Environment 2': 21,
    'Environment 3': 15,
    'Scenario 1': 1,
    'Scenario 2': 6,
    'Scenario 3': 31,
    'Scenario 4': 15,
  }))
    named(name, target);
  select('View details →').forEach((n, i) => bind(n, () => go([22, 21, 15][i])));
  select('View package →').forEach((n, i) => bind(n, () => go(i === 0 ? 28 : 15)));
  select('Open template').forEach((n, i) => bind(n, () => go(route === 15 ? 12 : i ? 15 : 6)));

  if (route === 26 || route === 11) {
    const rows: HTMLElement[] = [];
    for (const [id, destination] of Object.entries(runs).reverse()) {
      const row = rowOf(select('#' + id)[0]);
      if (!row) continue;
      bind(row, () => go(destination));
      rows.push(row);
    }
    for (const event of demo.events.slice(0, route === 11 ? 50 : 2)) {
      const row = localRow(rows[0], event.title, 'Mock · ' + event.target + ' · ' + event.status, () =>
        showEvent(event, go),
      );
      if (row) {
        row.dataset.status = event.status;
        row.dataset.time = event.time;
        row.dataset.environment = event.target.includes('testnet')
          ? 'Public testnet'
          : event.target === 'Protocol Lab'
            ? 'Local calculation'
            : 'Private sandbox';
      }
    }
    if (route === 11) {
      for (const result of previews()) {
        const row = localRow(rows[0], result.name, 'Local calculation · ' + result.time, () =>
          showResult(result, go),
        );
        if (row) {
          row.dataset.status = result.steps.some((step) => step.includes('FAIL')) ? 'Failed' : 'Passed';
          row.dataset.environment = 'Local calculation';
          row.dataset.time = result.createdAt ?? result.time;
        }
      }
      historyFilters(content, rows);
    } else {
      link('Settings', 25);
      link('Reflector', 28);
      link('Trustless Work', 15);
    }
  }
  if (route === 9) {
    for (const n of all('span', content).filter((el) =>
      /^(Run )?#2[45] · (v[34]|[69]\d+ bps)/.test(el.textContent),
    ))
      bind(n.parentElement, () => comparePicker(go));
    const toggle = select('Changed only')[0];
    const rows = select('Unchanged').map(rowOf);
    let changed = false;
    const filter = () => {
      changed = !changed;
      for (const row of rows) if (row) row.hidden = changed;
      toggle.textContent = changed ? 'Show all' : 'Changed only';
    };
    bind(layer('Changed only') || toggle, filter);
  }
  if (route === 16) contracts(content, go);
  if (route === 18) wireStatebox(content, go);
  if ([17, 18].includes(route)) {
    link('History', 11);
    link('Deployments', () => deployments(go, contract));
    link('Deployments 2', () => deployments(go, contract));
    link('Functions 3', () => go(18));
    link('Spec', () =>
      openPanel(
        'Function signature',
        route === 18
          ? 'get() → u64 · set(u64) → void · add(u64) → u64'
          : 'eligible(Address, i128, u64) → bool',
      ),
    );
  }
  if (route === 19 || route === 20) {
    link('Save', route === 19 ? 16 : () => notify('Protocol 28 exceeds the worker’s Protocol 25 limit.'));
    if (!desktop) bind(layer('Choose file')?.parentElement, () => chooseFile(upload));
    if (route === 19)
      link('Save', () => {
        go(16);
        notify('statebox.wasm is available in the sample library.');
      });
  }
  if (route === 30) {
    const anchor = layer('Scenario 1') ?? rowOf(select('Private state sanity')[0]);
    for (const item of scenarios())
      localRow(anchor, item.name, 'Local · ' + item.steps.length + ' steps', () => editScenario(item, go));
  }
  if (route === 30 || route === 27) {
    for (const [label, id] of Object.entries({
      'Private state sanity': 31,
      'Trustless Work single-release escrow': 15,
      'Reflector price conditions': 6,
      Reflector: 28,
      'Trustless Work': 15,
    }))
      link(label, id);
  }

  if (layer('Scenario sequence')) {
    wireShock(go);
    const run = () => calculate(go);
    named('Run scenario', run);
    link('Run scenario', run);
    link('Summary', 1);
    link('State', 38);
    link('Console', 40);
    link('Execution trace', 1);
    link('Diagnostics', () =>
      openPanel(
        'Diagnostics · sample run #27',
        '5 steps completed. Both assertions passed. No errors were recorded.',
      ),
    );
    bind(
      content.querySelector<HTMLElement>('[data-icon="list-filter"]'),
      () => {
        openPanel('Filter trace');
        for (const mode of ['All', 'Read', 'Apply', 'Simulate', 'Assert'])
          option(mode, () =>
            ['Read', 'Apply', 'Apply', 'Simulate', 'Assert'].forEach((value, i) => {
              const row = layer('Trace ' + (i + 1));
              if (row) row.hidden = mode !== 'All' && mode !== value;
            }),
          );
      },
      'Filter trace',
    );
  }
  if (route === 6 || route === 7) {
    named('Run scenario', 7);
    link('Run scenario', 7);
    link('Save', () => {
      record(
        'Price conditions · v3',
        { Inputs: 'Saved snapshot', Threshold: (demo.variables.thresholdBps ?? '9000') + ' bps' },
        'Protocol Lab',
      );
      notify('Saved the sample input snapshot in Mock activity.');
    });
    link('State', 8);
    link('Output', 8);
    link('Assertions', 8);
    link('Inputs', route === 7 ? 6 : 32);
    link('$vars.thresholdBps', 32);
    link('$vars.maxAgeSeconds', 24);
    for (const name of [
      'baseline',
      'shock',
      'shockCheck',
      'stale',
      'staleCheck',
      'callBeforeSeed',
      'assertResults',
    ])
      link(name, 8);
  }
  if (route === 32) {
    let threshold = Number(demo.variables.thresholdBps ?? 6500);
    const value = select('6500')[0] || select('u32 6500')[0];
    const outcome = select('shockCheck.returnValue = true').at(-1);
    const explanation = all('span', content).find((el) => el.textContent.startsWith('The shocked price'));
    const inputs: Record<string, string> = {};
    const sync = () => {
      if (value) value.textContent = String(threshold);
      if (outcome)
        outcome.textContent =
          'shockCheck.returnValue = ' + (threshold <= 7000 && BigInt(inputs.maxAgeSeconds ?? 7200) >= 236n);
      if (explanation)
        explanation.textContent =
          'The shocked price retains 70% of the original value. The new minimum is ' + threshold / 100 + '%.';
    };
    sync();
    if (value)
      bind(value, () =>
        form('Change threshold', { 'Threshold (bps)': String(threshold) }, ([n]) => {
          if (!/^\d+$/.test(n) || +n > 10000) return 'Enter a value from 0 to 10000.';
          threshold = +n;
          sync();
        }),
      );
    bind(content.querySelector<HTMLElement>('[data-icon="pencil"]'), () => value?.click(), 'Edit threshold');
    for (const name of ['maxAgeSeconds', 'baselinePrice', 'decimals']) {
      const [type, defaultValue] = variables[name];
      const field = select(defaultValue).at(-1);
      if (!field) continue;
      inputs[name] = demo.variables[name] ?? defaultValue;
      field.textContent = inputs[name];
      bind(field, () =>
        form('Review inputs', { [name + ' · ' + type]: inputs[name] }, ([value]) => {
          const error = validateVariable(name, value);
          if (error) return error;
          inputs[name] = value;
          field.textContent = value;
          sync();
        }),
      );
    }
    sync();
    link('Run in fresh environment', () => calculate(go, threshold, inputs));
  }

  const name = 'Protocol Lab';
  const workspace = localStorage.getItem('sorobox.workspace') ?? name;
  if (route === 25) {
    const rename = () =>
      form(
        'Workspace',
        {
          Name: workspace,
          Description:
            localStorage.getItem('sorobox.description') ||
            'Private Soroban state experiments and protocol integration tests.',
        },
        ([updated, description]) => {
          if (updated.length > 25) return 'Use 25 characters or fewer.';
          localStorage.setItem('sorobox.workspace', updated);
          localStorage.setItem('sorobox.description', description);
          go(25);
        },
      );
    link(name, rename);
    link('Private Soroban state experiments and protocol integration tests.', rename);
    link('Save changes', rename);
    link('Save', rename);
  }
  for (const el of labels(name)) el.textContent = workspace;
  const description = localStorage.getItem('sorobox.description');
  if (description)
    for (const el of labels('Private Soroban state experiments and protocol integration tests.'))
      el.textContent = description;
  if (route === 34) {
    const address = all('span', content).find((el) => /^C[A-Z2-7]{55}$/.test(el.textContent))!;
    const save = () =>
      form(
        'Add public reference',
        { 'Display name': 'Reflector exchanges oracle', 'Contract ID': address.textContent },
        ([label, id]) => {
          if (!/^C[A-Z2-7]{55}$/.test(id)) return 'Enter a 56-character public contract address.';
          saveEntry(label, id, 16, go);
        },
        'Save a local reference. No deployment or network lookup will run.',
      );
    bind(address, save);
    link('Reflector exchanges oracle', save);
    link('Public Stellar testnet', metadata);
    link('Save reference', save);
    link('Save', save);
  }
  if (route === 24) {
    link('Add actor', () =>
      form('Add actor', { Role: '', 'Public account ID': '' }, ([role, id]) => {
        if (!/^G[A-Z2-7]{55}$/.test(id)) return 'Enter a 56-character public account ID.';
        saveEntry(role, id, 24, go);
      }),
    );
    const variable = (name = '', value = '') =>
      form('Local variable', { Name: name, Type: 'u32', Value: value }, ([label, type, data]) => {
        if (!['u32', 'u64', 'i128', 'bool', 'string', 'Address'].includes(type))
          return 'Use u32, u64, i128, bool, string or Address.';
        if (type === 'bool' && !['true', 'false'].includes(data)) return 'Enter true or false.';
        if (type === 'Address' && !/^[GC][A-Z2-7]{55}$/.test(data)) return 'Enter a public address.';
        if (type === 'u32' || type === 'u64' || type === 'i128') {
          const bits = BigInt(type.slice(1));
          const limit = 2n ** (type === 'i128' ? bits - 1n : bits);
          if (
            !/^-?\d+$/.test(data) ||
            BigInt(data) < (type === 'i128' ? -limit : 0n) ||
            BigInt(data) >= limit
          )
            return 'Enter an integer within the ' + type + ' range.';
        }
        saveEntry(label, type + ' ' + data, 24, go);
      });
    link('Add variable', () => variable());
    link('Edit variable', () => editVariable('thresholdBps', go));
  }
  if (route === 16 || route === 24) {
    const first = route === 16 ? 'statebox.wasm' : 'sandboxOperator';
    const anchor = layer(route === 16 ? 'Contract 1' : 'Actor 1') ?? rowOf(select(first)[0]);
    for (const entry of entries().filter((entry) => entry.target === route))
      localRow(anchor, entry.name, 'Local · ' + entry.detail.slice(0, 18), () =>
        openPanel(entry.name, entry.detail),
      );
  }

  // Keep the full row keyboard accessible for sample evidence.
  for (const row of all('[data-layer]', content)) {
    const name = row.dataset.layer!;
    if (
      !/^(Run step|Step|Escrow step|Guard step|Role|Outcome|Operation|Read|Actor|Variable|Function|Resource|Reset impact|Future|Compare row) \d+$/.test(
        name,
      )
    )
      continue;
    const info = values(row);
    bind(row, () => {
      openPanel(info[0], info.slice(1).join(' · '));
      if (route === 6 || route === 7) option('Price checks', () => go(8));
      if (route === 33 && info.includes('Ready')) {
        const ops = [
          'statebox.get',
          'simulate.set',
          'oracle.put',
          undefined,
          undefined,
          'expect.rejection',
        ] as const;
        option('Add to local copy', () => forkShock(go, ops[Number(name.split(' ')[1]) - 1]));
      }
      if (route === 31) option('View local CLI report', showReport);
    });
  }
  wireControls(route, content, go);
  for (const arrow of all('[data-icon="chevron-down"]', content)) {
    if (arrow.closest('[role="button"]')) continue;
    const field = arrow.parentElement!;
    const trigger = field.querySelector<HTMLElement>('[role="button"]');
    if (trigger) bind(arrow, () => trigger.click(), 'Open ' + field.textContent);
  }
}
