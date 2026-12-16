import {
  demo,
  record,
  resetDemo,
  sandbox,
  saveDemo,
  setRuntime,
  worker,
  type DemoEvent,
  type Sandbox,
} from './demo';
import { confirmAction, create, form, notify, openPanel, option, panel, review } from './ui';

export type Go = (id: number) => void;
const testnet = 'Stellar testnet';
const amount = () => demo.variables.escrowAmount ?? '100.0000000 USDC';
export function outcome(text: string, status: DemoEvent['status'] = 'Passed') {
  const row = create('div', text);
  row.className = 'result ' + status.toLowerCase();
  row.append(create('strong', status));
  panel.append(row);
}

export function showEvent(event: DemoEvent, go: Go) {
  review(
    event.title,
    'Browser sample only. No network or worker request was sent.',
    {
      Destination: event.target,
      'Preview ID': event.id,
      Time: new Date(event.time).toLocaleString(),
      ...event.fields,
    },
    'Mock result',
  );
  outcome('Execution', event.status);
  if (event.status === 'Pending') option('Check status', () => checkStatus(go), event.id);
  option('Run history', () => go(11), 'All results');
  if (event.title === 'Release escrow' && event.status === 'Passed')
    option('Inspect sample #23', () => go(12), 'Confirmed example');
}

export function activity(go: Go) {
  openPanel(
    'Mock activity',
    'Only browser previews are listed here. Saved sample runs and CLI checks are separate.',
  );
  if (!demo.events.length)
    panel.append(create('p', 'No preview actions yet. Start with a deployment or a price capture.'));
  for (const event of demo.events)
    option(event.title, () => showEvent(event, go), event.target + ' · ' + event.status);
  option('Run history', () => go(11), 'All results');
}

export function resetWalkthrough(go: Go) {
  review(
    'Restart walkthrough?',
    'Clear the mock workers, sample Statebox values, signer, variable overrides, deployment records and preview activity in this browser.',
    {
      'Saved scenarios': 'Keep',
      'Local calculations': 'Keep',
      'WASM metadata': 'Keep',
      'CLI reports': 'Keep',
    },
  );
  confirmAction(
    'Restart walkthrough',
    () => {
      resetDemo();
      go(26);
      notify('Walkthrough restored to its starting state.');
    },
    true,
  );
}

export function selectEnvironment(go: Go) {
  openPanel(
    'Environments',
    'Choose a private destination for interactive calls. Saved runs and scenario templates retain their original target.',
  );
  for (const id of ['A', 'B'] as const) {
    const current = id === demo.selected ? 'Selected · ' : '';
    option(
      sandbox(id),
      () => {
        demo.selected = id;
        saveDemo();
        go(22);
      },
      current + (demo.workers[id].running ? 'Running' : 'Stopped'),
    );
  }
  option(testnet, () => go(15), demo.signer ? 'Mock signer ready' : 'Signer required');
  option('Manage environments', () => go(21), 'Protocol & limits');
}

export function runtime(go: Go, operation: 'Start' | 'Stop' | 'Reset', id = demo.selected) {
  const running = demo.workers[id].running;
  if (running && operation === 'Start') {
    openPanel('Start private environment', 'Select a stopped private sandbox.');
    for (const candidate of ['A', 'B'] as const) {
      const active = demo.workers[candidate].running;
      option(
        sandbox(candidate),
        () => {
          if (!active) runtime(go, 'Start', candidate);
          else {
            demo.selected = candidate;
            saveDemo();
            go(22);
          }
        },
        active ? 'Running · View' : 'Stopped · Start',
      );
    }
    return;
  }
  const title = operation + ' ' + sandbox(id);
  review(
    title,
    operation === 'Start'
      ? 'Provision a fresh isolated preview with an empty Statebox.'
      : 'This clears the selected preview’s state, deployments and balances. Run history and scenarios are retained.',
    {
      Worker: worker(id),
      Protocol: '25 · Trusted',
      'Read relay': 'Read-only',
      'After change': operation === 'Stop' ? 'Stopped' : 'New worker',
    },
  );
  confirmAction(
    operation + ' runtime',
    () => {
      demo.selected = id;
      const previous = worker(id);
      setRuntime(id, operation !== 'Stop');
      record(title, { Previous: previous, Current: worker(id) });
      go(22);
      notify(title + ' · Mock complete');
    },
    operation !== 'Start',
  );
}

export function cleanup(go: Go, retry = false) {
  review(
    retry ? 'Retry cleanup' : 'Review interrupted workers',
    'Only interrupted preview workers are eligible. Active previews keep their state.',
    {
      'Interrupted worker': demo.cleaned ? 'None' : 'demo-orphan-03',
      'Active workers': String(Object.values(demo.workers).filter((w) => w.running).length),
      'Saved runs': 'Retained',
    },
  );
  if (!demo.cleaned)
    confirmAction(
      'Remove interrupted worker',
      () => {
        demo.cleaned = true;
        const event = record(
          'Worker cleanup',
          { Worker: 'demo-orphan-03', Relay: 'Removed', Network: 'Removed' },
          'Local preview',
        );
        if (retry) runtime(go, 'Reset');
        else showEvent(event, go);
      },
      true,
    );
  else if (retry) option('Continue reset', () => runtime(go, 'Reset'));
  else option('View activity', () => activity(go));
}

export function requireRuntime(go: Go) {
  if (demo.workers[demo.selected].running) return true;
  review('Runtime stopped', 'Start the selected sandbox before continuing.', {
    Destination: sandbox(),
    Protocol: '25',
  });
  confirmAction('Start runtime', () => runtime(go, 'Start'));
  return false;
}

export function deploy(go: Go, name: string, protocol = 25) {
  if (protocol > 25) {
    review('Deployment blocked', 'Upload a compatible artifact or rebuild with soroban-sdk 25.3.2.', {
      Artifact: name,
      Required: 'Protocol ' + protocol,
      Available: 'Protocol 25',
    });
    option('Choose another artifact', () => go(19));
    return;
  }
  if (!requireRuntime(go)) return;
  const id = demo.selected;
  review(
    'Deploy contract',
    'Apply to this preview worker only. The artifact will stay in your contract library.',
    {
      Artifact: name,
      Destination: sandbox(),
      Worker: worker(),
      Protocol: String(protocol),
      Actor: 'sandboxOperator',
      Authorization: 'Trusted',
    },
  );
  confirmAction('Apply mock deployment', () => {
    const address = 'demo-contract-' + crypto.randomUUID().slice(0, 8);
    demo.deployments[id + ':' + name] = address;
    showEvent(
      record('Deploy ' + name, { Worker: worker(), Contract: address, 'Private receipt': 'Mock only' }),
      go,
    );
    option('View deployments', () => deployments(go, name), sandbox());
  });
}

export function deployments(go: Go, name: string) {
  openPanel('Deployments · ' + name, 'Select a private sandbox to review or deploy.');
  for (const id of ['A', 'B'] as const) {
    const address = demo.deployments[id + ':' + name];
    const original =
      id === 'A' && demo.workers.A.generation === 1 && demo.workers.A.running
        ? (
            {
              'statebox.wasm': 'CCP5UB…PDNPU',
              'consumer.wasm': 'CD34…2DS5',
              'oracle.wasm': 'CC2VNY…WQ3X',
            } as Record<string, string>
          )[name]
        : undefined;
    option(
      sandbox(id),
      () => {
        demo.selected = id;
        saveDemo();
        go(22);
      },
      address ?? original ?? (demo.workers[id].running ? 'No deployment' : 'Stopped'),
    );
  }
  confirmAction('Deploy to sandbox ' + demo.selected, () => deploy(go, name));
}

export function oracle(go: Go) {
  review('oracle.wasm', 'Private fixture · Protocol 25', {
    Write: 'put(price, timestamp)',
    Read: 'lastprice(asset)',
    Source: 'Captured observation',
    Destination: sandbox(),
  });
  option('Open price shock', () => go(1), 'Edit inputs');
  option('View deployments', () => deployments(go, 'oracle.wasm'), worker());
  confirmAction('Deploy oracle', () => deploy(go, 'oracle.wasm'));
}

export function signer(go: Go, resume = false) {
  review(
    'Configure release signer',
    'Choose a mock signing method for the escrow walkthrough. No wallet connection or credentials are needed.',
    {
      Role: 'releaseSigner',
      Account: 'GD12…N9HE',
      Network: testnet,
      Method: demo.signer || 'Missing',
    },
    'Testnet · Mock setup',
  );
  for (const method of ['Demo wallet', 'Server reference'])
    option(
      method,
      () => {
        demo.signer = method;
        saveDemo();
        if (resume) submit(go);
        else {
          go(15);
          notify('Mock signer configured · 6 of 6 roles ready');
        }
      },
      method === 'Demo wallet' ? 'Browser preview' : 'mock/releaseSigner',
    );
  if (demo.signer)
    option('Disconnect mock signer', () => {
      demo.signer = '';
      saveDemo();
      go(15);
    });
}

export function submit(go: Go) {
  if (demo.pending) return checkStatus(go);
  if (!demo.signer) {
    review('Release signer required', 'Configure the remaining role to review this sample submission.', {
      Network: testnet,
      Readiness: '5 of 6 ready',
      Role: 'releaseSigner',
    });
    confirmAction('Configure signer', () => signer(go, true));
    return;
  }
  review(
    'Review escrow release',
    'The preview stops at pending confirmation. No funds, signatures or network calls are involved.',
    {
      Destination: testnet,
      Escrow: 'C…demo',
      Recipient: 'GC46…X3KF',
      Amount: amount(),
      Method: demo.signer,
    },
    'Mock submission',
  );
  outcome('Signer roles · 6 of 6');
  outcome('Funder trustline');
  confirmAction('Submit mock transaction', () => {
    const event = record(
      'Release escrow',
      { Amount: amount(), Recipient: 'GC46…X3KF', Signer: demo.signer },
      testnet,
      'Pending',
    );
    demo.pending = event.id;
    saveDemo();
    showEvent(event, go);
  });
}

export function checkStatus(go: Go, sample = false) {
  const event = demo.events.find((e) => e.id === demo.pending);
  if (!event || sample) {
    review(
      'Pending submission · #26',
      'This saved example preserves an ambiguous response. Check the original reference before retrying.',
      {
        Network: testnet,
        'Sample hash': 'e8d4…4f12',
        Status: 'Pending',
        Resubmission: 'Blocked',
      },
    );
    option('Inspect a confirmed example', () => go(12), 'Run #23');
    option('Try the submission flow', () => submit(go), 'New mock');
    return;
  }
  review(
    'Check submission status',
    'Resolve the original preview ID without sending another request. Choose an outcome to test the next state.',
    {
      'Preview ID': event.id,
      Network: testnet,
      Amount: event.fields.Amount,
      Status: 'Pending',
    },
  );
  for (const status of ['Passed', 'Failed'] as const)
    option(
      status === 'Passed' ? 'Confirm release' : 'Show failed release',
      () => {
        event.status = status;
        event.fields['Release flag'] = String(status === 'Passed');
        event.fields['Outcome'] = status === 'Passed' ? 'Confirmed' : 'Rejected · no transfer';
        delete demo.pending;
        saveDemo();
        showEvent(event, go);
        if (status === 'Failed') option('Review and retry', () => submit(go));
      },
      'Mock outcome',
    );
  option('Keep pending', () => showEvent(event, go));
}

export function capture(go: Go) {
  review(
    'Capture observation',
    'Preview a read-only BTC / USD observation. Synthetic price changes stay on the private fixture.',
    {
      Source: 'Reflector · Testnet',
      Ledger: '6147617',
      Price: '4770010087415660149',
      Decimals: '14',
      'Source time': '1796761500',
    },
  );
  confirmAction('Save sample observation', () => {
    demo.capture = new Date().toISOString();
    showEvent(
      record(
        'Capture BTC / USD',
        { Source: 'Reflector', Ledger: '6147617', Price: '4770010087415660149', Decimals: '14' },
        testnet,
      ),
      go,
    );
    option('Use in price conditions', () => go(6), 'Private fixture');
  });
}

export function install(go: Go) {
  demo.reflectorInstalled = true;
  const event = record(
    'Install Reflector',
    { Version: '0.1.0', Artifacts: 'oracle.wasm · consumer.wasm', Templates: '2' },
    'Protocol Lab',
  );
  showEvent(event, go);
  option('Open Reflector', () => go(28), 'Installed');
  option('Open price conditions', () => go(6), '11 steps');
}

export function actor(go: Go, name: string, address: string) {
  const local = name === 'sandboxOperator';
  const key = (local ? demo.selected : 'testnet') + ':' + name;
  review(name, 'Actor details and funding preview.', {
    Address: address,
    Environment: local ? sandbox() : testnet,
    Authorization: local ? 'Trusted' : name === 'releaseSigner' ? demo.signer || 'Missing' : 'Sample signer',
    'Added in demo': (demo.balances[key] ?? '0') + ' XLM',
  });
  if (name === 'releaseSigner') option('Configure signer', () => signer(go));
  option(
    'Fund actor',
    () => {
      if (local && !requireRuntime(go)) return;
      form(
        'Fund ' + name,
        { 'Mock XLM': '100' },
        ([value]) => {
          if (!/^\d{1,6}$/.test(value) || +value < 1) return 'Enter a positive whole number up to 999999.';
          demo.balances[key] = (BigInt(demo.balances[key] ?? 0) + BigInt(value)).toString();
          const event = record(
            'Fund ' + name,
            { Amount: value + ' XLM', Account: address },
            local ? sandbox() : testnet,
          );
          queueMicrotask(() => showEvent(event, go));
        },
        'Preview only. No asset transfer or faucet request.',
      );
    },
    'Mock XLM',
  );
}
