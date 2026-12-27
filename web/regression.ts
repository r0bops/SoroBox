import { create, openPanel, panel } from './ui';
import { box, btn, send, verifyRegressionFile } from './lab-controls';
import { refreshPlayground, registerProjectWasm } from './playground';
import { localApiOrigin } from './local-api';
import './regression.css';

type Evidence = { label: string; raw?: string; decoded: string };
type Run = {
  events?: Evidence[];
  status: string;
  sha256: string;
  error: string | null;
  ledger: number;
  cpu: string | null;
  memory: string | null;
  writes: number;
  after: { account: string; vault: string } | null;
  storage: { key: string; before: string; after: string }[];
  returnXdr: string | null;
};
type Bundle = {
  digest: string;
  origin: { kind: 'private' | 'testnet'; ledger?: number; history?: unknown };
  tx: { hash: string; contract: string; fn: string; args: string[] };
  result: { original: Run; fixed: Run };
};

function download(bundle: Bundle) {
  const link = create('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(bundle)], { type: 'application/json' }));
  link.download = 'regression.sorobox.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function detail(label: string, text: string) {
  const details = create('details');
  details.append(create('summary', label), create('code', text));
  return details;
}

// Use the worker's decoded DiagnosticEvent. Keep the original record available
// when a topic is not a symbol, or the bounded decoder truncated the JSON.
function eventSummary(record: Evidence) {
  try {
    const { event } = JSON.parse(record.decoded);
    const { topics, data } = event.body.v0;
    const parts = [event.type, ...topics.map((t: { symbol?: string }) => t.symbol)];
    if (Array.isArray(data?.map)) {
      for (const { key, val } of data.map)
        if (key.symbol && val.i128 != null) parts.push(key.symbol + ' ' + val.i128);
    } else if (Array.isArray(data?.vec)) {
      for (const entry of data.vec) parts.push(entry.string ?? entry.symbol);
    } else if (data?.i128 != null) parts.push(data.i128);
    return parts.filter(Boolean).join(' · ') || record.label;
  } catch {
    return record.label;
  }
}

function eventSections(original: Run, fixed: Run) {
  const section = box('orbit-events');
  section.append(create('h4', 'Events'));
  for (const [name, run] of [
    ['Original', original],
    ['Fixed', fixed],
  ] as const) {
    const group = create('div');
    group.append(create('b', name));
    // The worker may return identical records more than once. Show the
    // multiplicity without treating repeated diagnostics as separate payouts.
    const counts = new Map<string, { record: Evidence; count: number }>();
    for (const record of run.events ?? []) {
      const key = record.raw ?? record.decoded;
      const previous = counts.get(key);
      if (previous) previous.count++;
      else counts.set(key, { record, count: 1 });
    }
    for (const { record, count } of counts.values()) {
      const repeats = count > 1 ? ' · ' + count + ' identical records' : '';
      group.append(
        detail(eventSummary(record) + repeats, [record.decoded, record.raw].filter(Boolean).join('\n\n')),
      );
    }
    if (!counts.size) {
      const entries = run.error?.match(/^\s*\d+:\s*\[(?:Diagnostic|Contract) Event\].+/gm);
      if (entries) group.append(detail('Event log', entries.join('\n')));
    }
    if (group.childElementCount > 1) section.append(group);
  }
  return section.childElementCount > 1 ? [section] : [];
}

function diff(a: Run, b: Run) {
  const table = create('table');
  const head = table.createTHead().insertRow();
  for (const text of ['Metric', 'Original', 'Fixed', 'Change']) head.append(create('th', text));
  const body = table.createTBody();
  function metric(label: string, left: string | number | null, right: string | number | null) {
    const row = body.insertRow();
    row.append(create('th', label));
    for (const value of [left, right])
      row.insertCell().textContent = value == null ? '—' : BigInt(value).toLocaleString('en-US');
    if (left != null && right != null) {
      const delta = BigInt(right) - BigInt(left);
      row.insertCell().textContent = (delta > 0n ? '+' : '') + delta.toLocaleString('en-US');
    } else row.insertCell().textContent = '—';
  }
  metric('CPU', a.cpu, b.cpu);
  metric('Memory (B)', a.memory, b.memory);
  metric('Ledger changes', a.writes, b.writes);
  if (a.after && b.after) {
    metric('Account', a.after.account, b.after.account);
    metric('Vault', a.after.vault, b.after.vault);
  }
  return table;
}

export async function openRegression() {
  openPanel('Failed TX → Proven Fix');
  const root = box('orbit');
  const content = box('orbit-content');
  const tabs = box('orbit-tabs');
  panel.append(root);
  root.append(tabs, content);
  let bundle: Bundle;
  let mode: 'recorded' | 'offline' | 'testnet' = 'recorded';
  let step = 0;
  function draw(index: number) {
    step = index;
    content.replaceChildren();
    const { original: a, fixed: b } = bundle.result;
    const demo = bundle.origin.kind === 'private';
    const select = (label: string, i: number) => {
      const button = btn(label, () => draw(i));
      button.setAttribute('aria-pressed', String(step === i));
      return button;
    };
    tabs.replaceChildren(select('01 Failure', 0), select('02 Compare', 1), select('03 Export', 2));
    // Only the pinned walkthrough has this exact business outcome. Later
    // captures of the same invocation may run against different balances.
    const vault = bundle.digest === 'e58bb54f675842779bbf531ed23b20054e70e64efd6e409a7eba4aa295a2c353';
    const source =
      mode === 'recorded'
        ? 'Recorded walkthrough'
        : mode === 'offline'
          ? 'Verified offline · 0 upstream requests'
          : 'Private comparison';
    const state = bundle.origin.history ? 'Previous ledger ' : 'Captured at reproduction · Ledger ';
    const origin = demo
      ? 'Private transaction'
      : 'Testnet ledger ' +
        bundle.origin.ledger?.toLocaleString('en-US') +
        ' · ' +
        state +
        a.ledger.toLocaleString('en-US');
    content.append(create('small', source + ' · ' + origin));
    if (step === 0) {
      content.append(
        create('h3', demo ? 'Why did deposit(100) fail?' : bundle.tx.fn + ' failed'),
        create(
          'p',
          demo
            ? 'The account holds 100 units. The original vault rejects a deposit equal to the available balance. Contract error #3 leaves both balances unchanged.'
            : vault
              ? 'The client asked to deposit 100 units for at least one share. The deployed vault has no deposit_min function, so the call trapped before writing any state.'
              : 'The original build failed again using captured reads. The sandbox uses trusted local authorization.',
        ),
        create('code', bundle.tx.hash),
        detail(
          'Invocation and error',
          [bundle.tx.contract, bundle.tx.fn, ...bundle.tx.args, a.error].join('\n'),
        ),
        btn('Compare both WASMs →', () => draw(1), 'primary'),
      );
      if (!demo && /^[a-f0-9]{64}$/.test(bundle.tx.hash)) {
        const link = create('a', 'View failed transaction on Stellar Expert ↗');
        link.href = 'https://stellar.expert/explorer/testnet/tx/' + bundle.tx.hash;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        content.querySelector('code')?.after(link);
      }
      if (localApiOrigin) {
        content.append(
          btn('Paste a failed testnet TX', () => void live()),
          offlineActions(),
        );
      } else
        content.append(
          create(
            'p',
            'Browser only. To paste your own testnet TX, run docker compose up and open the local sandbox.',
          ),
        );
    } else if (step === 1) {
      const cards = box('orbit-results');
      for (const [name, run] of [
        ['Original', a],
        ['Fixed', b],
      ] as const) {
        const card = box(
          '',
          create('b', name + ' · ' + run.status),
          create('small', run.sha256.slice(0, 16) + '…'),
        );
        cards.append(card);
      }
      content.append(
        create('h3', 'Same call, same captured reads'),
        cards,
        create(
          'p',
          demo
            ? 'The fix changes >= to >. The vault accepts the full balance and receives 100 units.'
            : vault
              ? 'The candidate adds deposit_min and returned 100 shares on a private worker. The testnet vault is unchanged.'
              : 'Both builds ran privately. Review the actual storage changes before treating success as correct behavior.',
        ),
        diff(a, b),
        create('p', 'CPU in instructions · Memory in bytes · Private ledger ' + a.ledger),
        ...b.storage.map((change, index) =>
          detail(
            'Storage change ' + (index + 1),
            change.key + '\n\nBefore\n' + change.before + '\n\nAfter\n' + change.after,
          ),
        ),
        ...eventSections(a, b),
        detail('WASM digests, return XDR and storage', JSON.stringify(bundle.result, null, 2)),
        btn('Export regression →', () => draw(2), 'primary'),
      );
      if (localApiOrigin) content.append(offlineActions());
    } else {
      content.append(
        create('h3', 'Keep the failure in CI'),
        create(
          'p',
          'This file includes both WASMs, the unsigned call, captured reads and expected results. Review the data before sharing.',
        ),
        btn('Download regression fixture', () => download(bundle), 'primary'),
        create(
          'p',
          'Save the download in the repository root. With the worker installed or Compose running, run',
        ),
        create('code', 'npm run judge:demo -- --require-worker regression.sorobox.json'),
        create('p', 'A mismatch, missing read or unavailable worker exits with a nonzero status.'),
      );
    }
    panel.scrollTop = 0;
  }
  function offlineActions() {
    const actions = box('orbit-offline');
    const picker = create('input');
    picker.type = 'file';
    picker.accept = '.json,application/json';
    picker.hidden = true;
    const status = create('p');
    status.setAttribute('role', 'status');
    const replay = btn('Replay on private worker', () => void verify(new Blob([JSON.stringify(bundle)])));
    const choose = btn('Open regression file', () => picker.click());
    picker.onchange = () => {
      const file = picker.files?.[0];
      if (file) void verify(file);
      picker.value = '';
    };
    async function verify(file: Blob) {
      const controls = Array.from(root.querySelectorAll('button'));
      try {
        if (!file.size || file.size > 32 * 1024 * 1024)
          throw Error('Choose a regression JSON file up to 32 MiB.');
        controls.forEach((el) => (el.disabled = true));
        status.textContent = 'Checking both WASMs on isolated workers with captured reads…';
        if (!(await refreshPlayground()).available)
          throw Error('Run docker compose up and open http://127.0.0.1:5191/sandbox.');
        const result = await verifyRegressionFile(file);
        if (!result.regression) throw Error('Missing replay evidence.');
        bundle = result.regression as Bundle;
        mode = 'offline';
        draw(1);
      } catch (error) {
        status.textContent = (error as Error).message;
      } finally {
        controls.forEach((el) => (el.disabled = false));
      }
    }
    if (bundle) actions.append(replay);
    actions.append(choose, picker, status);
    return actions;
  }

  async function live() {
    tabs.replaceChildren();
    content.replaceChildren(
      create('h3', 'Reproduce a testnet invocation'),
      create(
        'p',
        'Use a single failed Soroban call. We use captured state or supported recent history and replay locally with trusted authorization. No transaction is broadcast. The candidate is saved in Contracts.',
      ),
    );
    const hash = create('input');
    hash.placeholder = '64-character testnet TX hash';
    hash.setAttribute('aria-label', 'Failed testnet transaction hash');
    const file = create('input');
    file.type = 'file';
    file.accept = '.wasm';
    file.setAttribute('aria-label', 'Fixed WASM');
    const saved = create('select');
    saved.setAttribute('aria-label', 'Saved candidate WASM');
    saved.add(new Option('Upload a new WASM', ''));
    saved.onchange = () => {
      file.hidden = !!saved.value;
    };
    const status = create('p');
    status.setAttribute('role', 'status');
    const back = btn('Back', () => (bundle ? draw(0) : panel.close()));
    const run = btn(
      'Reproduce and compare',
      async () => {
        run.disabled = back.disabled = true;
        try {
          const candidate = file.files?.[0];
          const id = hash.value.trim();
          if (!/^[a-f0-9]{64}$/i.test(id)) throw Error('Enter a 64-character transaction hash.');
          if (!candidate && !saved.value) throw Error('Select a fixed WASM.');
          status.textContent = 'Checking the fixed WASM…';
          if (!(await refreshPlayground()).available)
            throw Error('Start docker compose up and open http://127.0.0.1:5191/sandbox.');
          const artifactId = saved.value || (await registerProjectWasm(candidate!)).id;
          status.textContent = 'Reading testnet, then replaying both versions privately…';
          const result = await send('proveFix', { id, artifactId });
          if (!result.regression) throw Error('Comparison unavailable.');
          mode = 'testnet';
          bundle = result.regression as Bundle;
          draw(1);
        } catch (error) {
          status.textContent = (error as Error).message;
        } finally {
          run.disabled = back.disabled = false;
        }
      },
      'primary',
    );
    content.append(hash, create('h3', 'Fixed WASM'), saved, file, run, status, back);
    hash.focus();
    const state = await refreshPlayground();
    for (const artifact of state.artifacts.filter((a) => a.deployment.ready))
      saved.add(new Option(artifact.fileName + ' · ' + artifact.sha256.slice(0, 12), artifact.id));
    saved.hidden = saved.length === 1;
  }
  content.textContent = 'Loading recorded evidence…';
  try {
    const response = await fetch('/failed-tx.sorobox.json');
    if (!response.ok) throw Error();
    bundle = await response.json();
    draw(0);
  } catch {
    content.textContent = 'Recorded evidence unavailable. Reload to retry the walkthrough.';
    if (localApiOrigin)
      content.append(
        btn('Paste a failed testnet TX', () => void live()),
        offlineActions(),
      );
  }
}
